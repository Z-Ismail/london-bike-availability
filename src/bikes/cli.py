"""bikes download | load"""

import argparse
from pathlib import Path

from bikes import archive, warehouse

ARCHIVE = Path("data/archive")
DB = Path("data/bikes.duckdb")


def main() -> None:
    parser = argparse.ArgumentParser(prog="bikes")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("download", help="fetch new months from the CityBikes archive")
    load = commands.add_parser("load", help="load the archive into a database")
    load.add_argument("--to", choices=["duckdb", "snowflake"], default="duckdb")
    args = parser.parse_args()
    if args.command == "download":
        print(f"{len(archive.download(ARCHIVE))} months in {ARCHIVE}")
    elif args.command == "load":
        rows = (
            warehouse.load(DB, ARCHIVE)
            if args.to == "duckdb"
            else warehouse.load_snowflake(ARCHIVE)
        )
        print(f"{rows:,} rows loaded into {args.to}")
