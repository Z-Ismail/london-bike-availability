"""Write what the page needs: the docks, their usual counts and test cases for the browser code."""

import json
from pathlib import Path

import duckdb
import numpy as np

FIRST_SLOT, LAST_SLOT = 36, 143  # 6:00 to 23:50
REPLAY_DAY = "2026-11-10"  # the last Tuesday in the archive, with no gaps
BIKES_SCALE, EMPTY_SCALE, UNKNOWN = 4, 250, 255


def usual(con: duckdb.DuckDBPyConnection, days: int = 20) -> tuple[dict, bytes]:
    """The last few weeks' average per dock, day kind and slot, packed into one byte each."""
    frame = con.execute(
        """
        with recent as (
            select c.dock_id, s.weekday >= 6 as weekend, s.slot_of_day, c.bikes, s.london_date
            from dock_counts_10min c join slots s using (slot_at)
            where s.slot_of_day between ? and ?
            qualify row_number() over (
                partition by c.dock_id, s.weekday >= 6, s.slot_of_day order by c.slot_at desc
            ) <= ?
        )
        select dock_id, weekend, slot_of_day, avg(bikes) as bikes,
            avg(case when bikes = 0 then 1.0 when bikes > 0 then 0 end) as share_empty,
            count(bikes) as days
        from recent group by all
        """,
        [FIRST_SLOT, LAST_SLOT, days],
    ).df()
    docks = con.execute(
        """
        select dock_id, dock_name, latitude, longitude from docks
        where dock_id in (
            select dock_id from dock_counts_10min
            where bikes is not null
                and slot_at > (select max(slot_at) from slots) - interval '30 days'
        )
        order by dock_name
        """
    ).fetchall()
    near: dict[str, list[str]] = {}
    for dock, other in con.execute(
        "select dock_id, near_dock_id from near_docks order by dock_id, metres"
    ).fetchall():
        near.setdefault(dock, []).append(other)

    place = {row[0]: i for i, row in enumerate(docks)}
    slots = LAST_SLOT - FIRST_SLOT + 1
    packed = np.full((len(docks), 2, slots, 2), UNKNOWN, np.uint8)
    f = frame[(frame.days >= 5) & frame.dock_id.isin(place)]
    where = (
        f.dock_id.map(place).to_numpy(),
        f.weekend.astype(int).to_numpy(),
        f.slot_of_day.astype(int).to_numpy() - FIRST_SLOT,
    )
    packed[(*where, 0)] = (f.bikes * BIKES_SCALE).round().clip(0, 254)
    packed[(*where, 1)] = (f.share_empty * EMPTY_SCALE).round()
    up_to = con.execute("select max(london_date)::varchar from slots").fetchone()[0]
    info = {
        "usual_up_to": up_to,
        "first_slot": FIRST_SLOT,
        "slots": slots,
        "docks": [
            {
                "id": d,
                "name": n.split(" - ", 1)[-1].replace(" ,", ",").strip(),
                "lat": a,
                "lon": o,
                "near": near[d],
            }
            for d, n, a, o in docks
        ],
    }
    return info, packed.tobytes()


def replay(con: duckdb.DuckDBPyConnection, info: dict, day: str) -> bytes:
    """One real day of counts, a byte per dock and slot, in the page's dock order."""
    place = {dock["id"]: i for i, dock in enumerate(info["docks"])}
    counts = np.full((len(place), LAST_SLOT - FIRST_SLOT + 1), UNKNOWN, np.uint8)
    rows = con.execute(
        """
        select c.dock_id, s.slot_of_day, c.bikes
        from dock_counts_10min c join slots s using (slot_at)
        where s.london_date = ? and s.slot_of_day between ? and ? and c.bikes is not null
        """,
        [day, FIRST_SLOT, LAST_SLOT],
    ).fetchall()
    for dock, slot, bikes in rows:
        if dock in place:
            counts[place[dock], int(slot) - FIRST_SLOT] = min(bikes, UNKNOWN - 1)
    return counts.tobytes()


def page_data(db: Path, models: Path, site: Path) -> None:
    site.mkdir(parents=True, exist_ok=True)
    with duckdb.connect(str(db), read_only=True) as con:
        info, packed = usual(con)
        info["replay_date"] = REPLAY_DAY
        counts = replay(con, info, REPLAY_DAY)
    (site / "docks.json").write_text(json.dumps(info, separators=(",", ":")))
    (site / "usual.bin").write_bytes(packed)
    (site / "replay.bin").write_bytes(counts)
    results = []
    for path in sorted(models.glob("model_*.json")):
        model = json.loads(path.read_text())
        (site / path.name).write_text(json.dumps(model, separators=(",", ":")))
        results.append(json.loads((models / f"report_{model['minutes']}.json").read_text()))
    (site / "results.json").write_text(json.dumps(results, indent=1))


def browser_cases(model, x, n: int = 500) -> list[dict]:
    """Inputs with the answer Python gives, so the browser code can be checked against it."""
    sample = x.sample(n, random_state=0)
    values = sample[[*model.export()["inputs"]]].astype(float)
    return [
        {"inputs": [None if np.isnan(v) else v for v in row], "empty": float(p)}
        for row, p in zip(values.to_numpy(), model.predict(sample), strict=True)
    ]
