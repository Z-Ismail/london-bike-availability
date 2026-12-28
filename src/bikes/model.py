"""Predict the chance that a dock is empty 30 or 60 minutes from now."""

from dataclasses import dataclass

import lightgbm as lgb
import numpy as np
import pandas as pd

HORIZONS = (30, 60)


def inputs(minutes: int) -> list[str]:
    return [
        "bikes", "spaces", "change_10", "change_30", "change_60", "near_bikes",
        "usual_bikes", f"usual_change_{minutes}", f"usual_empty_{minutes}",
        f"yesterday_{minutes}", "slot_of_day", "weekday",
    ]  # fmt: skip


def logit(p):
    return np.log(p / (1 - p))


@dataclass
class Rule:
    """The rule to beat: bikes now plus the usual change, looked up in a table of past outcomes."""

    minutes: int
    table: pd.Series | None = None
    average: float = 0.0

    def _groups(self, x: pd.DataFrame) -> pd.DataFrame:
        expected = x.bikes + x[f"usual_change_{self.minutes}"].fillna(0)
        return pd.DataFrame(
            {
                "expected": (expected * 2).round().clip(-8, 40).astype(int),
                "hours": (x.slot_of_day // 18).astype(int),  # three-hour blocks
                "empty_now": x.bikes == 0,
            }
        )

    def fit(self, x: pd.DataFrame, empty: np.ndarray) -> "Rule":
        self.average = float(empty.mean())
        groups = self._groups(x).assign(empty=empty)
        seen = groups.groupby(["expected", "hours", "empty_now"]).empty.agg(["sum", "count"])
        # Pull groups with few examples towards the average.
        self.table = ((seen["sum"] + 20 * self.average) / (seen["count"] + 20)).rename("chance")
        return self

    def predict(self, x: pd.DataFrame) -> np.ndarray:
        found = self._groups(x).join(self.table, on=list(self.table.index.names)).chance
        return found.fillna(self.average).clip(1e-6, 1 - 1e-6).to_numpy()


@dataclass
class Model:
    """LightGBM that starts from the rule's answer and learns the corrections."""

    minutes: int
    rule: Rule | None = None
    trees: lgb.Booster | None = None

    def fit(self, x, empty, x_tune, empty_tune, threads=0) -> "Model":
        self.rule = Rule(self.minutes).fit(x, empty)
        columns = inputs(self.minutes)

        def data(x, y, **kw):
            return lgb.Dataset(x[columns], y, init_score=logit(self.rule.predict(x)), **kw)

        train = data(x, empty)
        self.trees = lgb.train(
            {
                "objective": "binary",
                "learning_rate": 0.05,
                "num_leaves": 63,
                "min_data_in_leaf": 2000,
                "lambda_l2": 5,
                "boost_from_average": False,
                "seed": 7,
                "num_threads": threads,
                "verbose": -1,
            },  # fmt: skip
            train,
            num_boost_round=1000,
            valid_sets=[data(x_tune, empty_tune, reference=train)],
            callbacks=[lgb.early_stopping(40, verbose=False)],
        )
        return self

    def predict(self, x: pd.DataFrame) -> np.ndarray:
        raw = self.trees.predict(x[inputs(self.minutes)], raw_score=True)
        return 1 / (1 + np.exp(-(logit(self.rule.predict(x)) + raw)))
