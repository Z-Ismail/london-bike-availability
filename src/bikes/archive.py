"""Download monthly bike counts from the CityBikes archive (ODbL, https://data.citybik.es)."""

import json
import urllib.request
from datetime import date
from pathlib import Path

import pyarrow.parquet as pq

BASE = "https://data.citybik.es/dumps/by-network"
SUFFIX = "-santander-cycles-stats.parquet"
REQUIRED = {"nuid", "name", "latitude", "longitude", "bikes", "free", "timestamp"}


def _get(url: str) -> bytes:
    with urllib.request.urlopen(url, timeout=120) as response:
        return response.read()


def available(year: int) -> dict[str, int]:
    """File name to size, for each London month published in a year."""
    listing = json.loads(_get(f"{BASE}/{year}/"))
    return {f["name"]: f["size"] for f in listing if f["name"][6:] == SUFFIX}


def check(path: Path) -> int:
    """Return the row count, or raise if the file can't be used."""
    meta = pq.read_metadata(path)
    missing = REQUIRED - set(meta.schema.to_arrow_schema().names)
    if missing:
        raise ValueError(f"{path.name} is missing columns: {sorted(missing)}")
    if meta.num_rows == 0:
        raise ValueError(f"{path.name} is empty")
    return meta.num_rows


def download(folder: Path, first_year: int = 2024, last_year: int | None = None) -> list[Path]:
    """Fetch every month we don't hold yet, or whose published size has changed."""
    folder.mkdir(parents=True, exist_ok=True)
    paths = []
    for year in range(first_year, (last_year or date.today().year) + 1):
        for name, size in sorted(available(year).items()):
            path = folder / name
            if not path.exists() or path.stat().st_size != size:
                part = path.with_suffix(".part")
                part.write_bytes(_get(f"{BASE}/{year}/{name}"))
                check(part)
                part.replace(path)
            paths.append(path)
    return paths
