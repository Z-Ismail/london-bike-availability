"""Train on the past, tune on the next month, score on the weeks after that."""

import json
from pathlib import Path

import duckdb
import numpy as np

from bikes import evaluate, export
from bikes.model import HORIZONS, Model, inputs

# Exploring the idea used the October and November weeks, so this score guides choices.
# The final test needs weeks after 13 November 2026.
TRAIN = ("2025-01-01", "2026-09-01")
TUNE = ("2026-09-01", "2026-10-01")
TEST = ("2026-10-01", "2026-11-13")


def read(db: Path, minutes: int, period: tuple[str, str], keep: float = 1.0):
    columns = ", ".join(f"cast({c} as float) as {c}" for c in inputs(minutes))
    with duckdb.connect(str(db), read_only=True) as con:
        frame = con.execute(
            f"""
            select {columns}, bikes_in_{minutes} = 0 as empty, cast(slot_at as date) as day
            from dock_features
            where slot_at >= ?::timestamp and slot_at < ?::timestamp - interval '{minutes} minutes'
                and bikes_in_{minutes} is not null
                and hash(dock_id, slot_at) % 1000 < ?
            """,
            [*period, int(keep * 1000)],
        ).df()
    return frame, frame.pop("empty").to_numpy().astype(np.int8), frame.pop("day").to_numpy()


def run(db: Path, folder: Path, minutes: int, keep: float = 0.2, threads: int = 0) -> dict:
    x, empty, _ = read(db, minutes, TRAIN, keep)
    x_tune, empty_tune, _ = read(db, minutes, TUNE, 0.5)
    model = Model(minutes).fit(x, empty, x_tune, empty_tune, threads)
    trained_on = len(x)
    del x, x_tune

    x, empty, day = read(db, minutes, TEST)
    chance, rule = model.predict(x), model.rule.predict(x)
    has_bike = (x.bikes > 0).to_numpy()
    e, c, r = empty[has_bike], chance[has_bike], rule[has_bike]
    report = {
        "minutes": minutes,
        "trained_on": trained_on,
        "trees": model.trees.best_iteration,
        "test": {
            "from": TEST[0],
            "to": TEST[1],
            "rows": int(has_bike.sum()),
            "empty": float(e.mean()),
        },
        "model": evaluate.scores(e, c),
        "rule": evaluate.scores(e, r),
        "fewest_bikes_now": evaluate.scores(e, -x.bikes.to_numpy()[has_bike]),
        "against_rule": evaluate.gain_by_day(day[has_bike], e, c, r),
        "calibration": evaluate.calibration(e, c),
        "all_docks": {
            "model": evaluate.scores(empty, chance),
            "rule": evaluate.scores(empty, rule),
        },
    }
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f"cases_{minutes}.json").write_text(json.dumps(export.browser_cases(model, x)))
    (folder / f"model_{minutes}.json").write_text(json.dumps(model.export()))
    (folder / f"report_{minutes}.json").write_text(json.dumps(report, indent=2))
    return report


def run_all(db: Path, folder: Path) -> list[dict]:
    return [run(db, folder, m) for m in HORIZONS]
