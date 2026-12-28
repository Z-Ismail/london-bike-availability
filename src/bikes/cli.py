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
    commands.add_parser("load", help="load the archive into the local database")
    args = parser.parse_args()
    if args.command == "download":
        print(f"{len(archive.download(ARCHIVE))} months in {ARCHIVE}")
    elif args.command == "load":
        print(f"{warehouse.load(DB, ARCHIVE):,} rows loaded into {DB}")
