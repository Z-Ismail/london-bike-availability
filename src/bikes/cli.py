"""bikes download | load | train | page"""

import argparse
from pathlib import Path

from bikes import archive, export, train, warehouse

ARCHIVE = Path("data/archive")
DB = Path("data/bikes.duckdb")
MODELS = Path("models")
SITE = Path("site/data")


def main() -> None:
    parser = argparse.ArgumentParser(prog="bikes")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("download", help="fetch new months from the CityBikes archive")
    load = commands.add_parser("load", help="load the archive into a database")
    load.add_argument("--to", choices=["duckdb", "snowflake"], default="duckdb")
    commands.add_parser("train", help="train and score both models")
    commands.add_parser("page", help="write the data the page needs")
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
    elif args.command == "train":
        for r in train.run_all(DB, MODELS):
            print(
                f"{r['minutes']} min: {r['model']['warnings_right']:.1%} of warnings right, "
                f"simple rule {r['rule']['warnings_right']:.1%}"
            )
    elif args.command == "page":
        export.page_data(DB, MODELS, SITE)
