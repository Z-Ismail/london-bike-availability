"""Load raw counts into the local DuckDB file that dbt builds on."""

from pathlib import Path

import duckdb

COLUMNS = "nuid, name, latitude, longitude, bikes, free, timestamp"


def load(db: Path, archive: Path) -> int:
    with duckdb.connect(str(db)) as con:
        con.execute("create schema if not exists raw")
        con.execute(
            f"create or replace table raw.dock_counts as select {COLUMNS} from read_parquet(?)",
            [str(archive / "*.parquet")],
        )
        return con.execute("select count(*) from raw.dock_counts").fetchone()[0]
