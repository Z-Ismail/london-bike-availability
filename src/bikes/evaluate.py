"""Score predictions the way someone walking to a dock would judge them."""

import numpy as np
import pandas as pd
from sklearn.metrics import average_precision_score, brier_score_loss, roc_auc_score


def warnings_right(empty: np.ndarray, chance: np.ndarray) -> float:
    """Give as many warnings as there were empty docks. What share were right?"""
    n = int(empty.sum())
    order = np.lexsort((np.random.default_rng(0).random(len(chance)), -chance))
    return float(empty[order[:n]].mean())


def scores(empty: np.ndarray, chance: np.ndarray) -> dict:
    out = {
        "warnings_right": warnings_right(empty, chance),
        "average_precision": float(average_precision_score(empty, chance)),
        "roc_auc": float(roc_auc_score(empty, chance)),
    }
    if chance.min() >= 0 and chance.max() <= 1:
        out["brier"] = float(brier_score_loss(empty, chance))
    return out


def calibration(empty, chance, edges=(0, 0.02, 0.05, 0.1, 0.2, 0.4, 0.6, 0.8, 1.0)) -> list[dict]:
    """When it said 15%, how often did it happen?"""
    group = pd.cut(chance, edges, include_lowest=True)
    table = pd.DataFrame({"said": chance, "happened": empty}).groupby(group, observed=True)
    out = table.agg(said=("said", "mean"), happened=("happened", "mean"), n=("said", "size"))
    return out.reset_index(drop=True).to_dict("records")


def gain_by_day(day, empty, model, rule, draws=1000) -> dict:
    """How much closer the model's chances are than the rule's, resampling whole days."""
    daily = (
        pd.DataFrame({"day": day, "model": (model - empty) ** 2, "rule": (rule - empty) ** 2})
        .groupby("day")
        .sum()
    )
    rng = np.random.default_rng(0)
    picks = rng.integers(0, len(daily), (draws, len(daily)))
    gains = 1 - daily.model.to_numpy()[picks].sum(1) / daily.rule.to_numpy()[picks].sum(1)
    low, high = np.percentile(gains, [2.5, 97.5])
    return {
        "gain": float(1 - daily.model.sum() / daily.rule.sum()),
        "low": float(low),
        "high": float(high),
        "days_better": int((daily.model < daily.rule).sum()),
        "days": len(daily),
    }
