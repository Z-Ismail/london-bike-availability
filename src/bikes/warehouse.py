"""Load raw counts into the local DuckDB file that dbt builds on."""

from pathlib import Path

import duckdb

COLUMNS = "nuid, name, latitude, longitude, bikes, free, timestamp as observed_at"


def load(db: Path, archive: Path) -> int:
    with duckdb.connect(str(db)) as con:
        con.execute("create schema if not exists raw")
        con.execute(
            f"create or replace table raw.dock_counts as select {COLUMNS} from read_parquet(?)",
            [str(archive / "*.parquet")],
        )
        return con.execute("select count(*) from raw.dock_counts").fetchone()[0]


def load_snowflake(archive: Path) -> int:
    """Upload the archive to a Snowflake stage and copy it into the raw table."""
    import os

    import snowflake.connector  # only needed for this command

    files = sorted(archive.glob("*.parquet"))
    if not files:
        raise FileNotFoundError(f"no parquet files in {archive}")
    with snowflake.connector.connect(
        account=os.environ["SNOWFLAKE_ACCOUNT"],
        user=os.environ["SNOWFLAKE_USER"],
        private_key_file=os.environ["SNOWFLAKE_PRIVATE_KEY_PATH"],
        role="BIKES_BUILDER",
        warehouse="BIKES_WH",
        database="BIKES",
        schema="RAW",
    ) as con:
        run = con.cursor().execute
        # Without use_logical_type, Snowflake reads the files' microseconds as seconds.
        run(
            "create or replace stage archive file_format = (type = parquet use_logical_type = true)"
        )
        for path in files:
            run(f"put 'file://{path.resolve()}' @archive auto_compress = false")
        run(
            """
            create or replace table dock_counts as
            select
                $1:nuid::varchar as nuid,
                $1:name::varchar as name,
                $1:latitude::float as latitude,
                $1:longitude::float as longitude,
                $1:bikes::int as bikes,
                $1:free::int as free,
                $1:timestamp::timestamp_ntz as observed_at
            from @archive
            """
        )
        return run("select count(*) from dock_counts").fetchone()[0]
