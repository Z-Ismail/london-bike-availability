"""Build the dbt models on made-up counts and check the rules that matter."""

import os
import subprocess
from datetime import datetime, timedelta
from pathlib import Path

import duckdb
import pandas as pd
import pytest

ROOT = Path(__file__).parent.parent
START = datetime(2026, 1, 5)  # a Monday
CUT = START + timedelta(days=12, hours=9)


def made_up(days=16, future_bikes=None):
    """Five docks that change every 10 minutes. Dock e closes on day 8."""
    rows = []
    for step in range(days * 144):
        at = START + timedelta(minutes=10 * step - 3)
        for i, dock in enumerate("abcde"):
            if dock == "e" and step > 8 * 144:
                continue
            bikes = (step * (i + 3) + step // 144) % 7
            if future_bikes is not None and at > CUT:
                bikes = future_bikes + step % 2
            rows.append((dock, dock, 51.5 + i / 1000, -0.1, bikes, 10 - bikes, at))
    names = ["nuid", "name", "latitude", "longitude", "bikes", "free", "observed_at"]
    return pd.DataFrame(rows, columns=names)


def build(folder, counts):
    db = folder / "t.duckdb"
    with duckdb.connect(str(db)) as con:
        con.execute("create schema raw")
        con.execute("create table raw.dock_counts as select * from counts")
    env = os.environ | {"BIKES_DB": str(db), "DBT_TARGET_PATH": str(folder / "target")}
    done = subprocess.run(
        ["dbt", "build", "--profiles-dir", "."],
        cwd=ROOT / "dbt",
        env=env,
        capture_output=True,
        text=True,
    )
    assert done.returncode == 0, done.stdout[-3000:]
    con = duckdb.connect(str(db), read_only=True)
    return {
        t: con.sql(f"select * from {t} order by dock_id, slot_at").df()
        for t in ("dock_features", "dock_counts_10min")
    }


@pytest.fixture(scope="module")
def real(tmp_path_factory):
    return build(tmp_path_factory.mktemp("real"), made_up())


def test_inputs_never_see_the_future(real, tmp_path):
    changed = build(tmp_path, made_up(future_bikes=8))["dock_features"]
    inputs = [c for c in changed if not c.startswith("bikes_in_")]
    before = [
        f[f.slot_at <= CUT][inputs].reset_index(drop=True) for f in (real["dock_features"], changed)
    ]
    assert len(before[0]) > 1000
    pd.testing.assert_frame_equal(*before)


def test_outcome_is_the_count_30_minutes_later(real):
    counts = real["dock_counts_10min"].set_index(["dock_id", "slot_at"]).bikes
    f = real["dock_features"].dropna(subset=["bikes_in_30"])
    later = [
        counts[(d, t + timedelta(minutes=30))] for d, t in zip(f.dock_id, f.slot_at, strict=True)
    ]
    assert (f.bikes_in_30.to_numpy() == later).all()


def test_a_dock_that_stops_changing_is_closed(real):
    e = real["dock_counts_10min"].query("dock_id == 'e'").set_index("slot_at").bikes
    closed = START + timedelta(days=8)
    assert e[: closed + timedelta(hours=71)].notna().all()
    assert e[closed + timedelta(hours=73) :].isna().all()
