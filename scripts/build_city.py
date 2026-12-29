"""Build the 3D city behind the docks: a satellite photo, and tiles of buildings and streets.

The photo is Copernicus Sentinel-2, taken on 25 May 2026. Buildings and streets are from Overture
Maps, which includes OpenStreetMap. Needs tippecanoe (https://github.com/felt/tippecanoe).
"""

import json
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request
from pathlib import Path

import duckdb
import numpy as np
import rasterio
from PIL import Image, ImageEnhance, ImageFilter
from rasterio.transform import from_origin
from rasterio.warp import Resampling, reproject

RELEASE = "2026-12-16.0"
BUCKET = "https://overturemaps-us-west-2.s3.amazonaws.com/"
SCENES = "/vsicurl/https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/30/U/"
PHOTOS = [
    SCENES + "XC/2026/5/S2C_30UXC_20260525_0_L2A/TCI.tif",
    SCENES + "YC/2026/5/S2C_30UYC_20260525_0_L2A/TCI.tif",
]
CITY = Path(__file__).parent.parent / "site" / "city"

# West, south, east, north. `map3d.js` places the photos at the same corners.
CLOSE = (-0.2425, 51.4495, 0.0076, 51.5535)
WIDE = (-0.62, 51.29, 0.38, 51.71)

FLOOR = 3.3  # metres
ROADS = """subtype = 'road' and class in ('motorway', 'trunk', 'primary', 'secondary', 'tertiary',
    'residential', 'unclassified', 'living_street', 'pedestrian')"""


def files(prefix: str) -> list[str]:
    found, token = [], ""
    while True:
        query = f"?list-type=2&prefix=release/{RELEASE}/{prefix}/"
        if token:
            query += "&continuation-token=" + urllib.parse.quote(token, safe="")
        page = urllib.request.urlopen(BUCKET + query).read().decode()
        found += [BUCKET + key for key in re.findall("<Key>([^<]*parquet)</Key>", page)]
        more = re.search("<NextContinuationToken>([^<]*)", page)
        if not more:
            return found
        token = more.group(1)


def photo(box, width: int, height: int) -> np.ndarray:
    west, south, east, north = box
    pixels = np.zeros((3, height, width), np.uint8)
    for path in PHOTOS:
        layer = np.zeros_like(pixels)
        with rasterio.open(path) as source:
            reproject(
                rasterio.band(source, [1, 2, 3]),
                layer,
                src_nodata=0,
                dst_transform=from_origin(
                    west, north, (east - west) / width, (north - south) / height
                ),
                dst_crs="EPSG:4326",
                resampling=Resampling.lanczos,
            )
        empty = pixels.max(0) == 0
        pixels[:, empty] = layer[:, empty]
    return pixels.transpose(1, 2, 0)


def save_photos() -> np.ndarray:
    """Each photo twice: as taken, and darkened for when it is night in London."""
    for name, box, width, height in [("wide", WIDE, 2048, 1384), ("close", CLOSE, 2600, 1735)]:
        image = Image.fromarray(photo(box, width, height))
        image = image.filter(ImageFilter.UnsharpMask(1.2, 60, 2))
        day = (255 * (np.asarray(image) / 255) ** 0.72).astype(np.uint8)
        grey = np.asarray(ImageEnhance.Color(image).enhance(0.45)) / 255
        night = 255 * (grey**1.15 * [0.30, 0.38, 0.58] + [0.018, 0.03, 0.06])
        for time, pixels in [("day", day), ("night", night.clip(0, 255).astype(np.uint8))]:
            Image.fromarray(pixels).save(CITY / f"{name}-{time}.webp", quality=60, method=6)
    return day


def fetch(con: duckdb.DuckDBPyConnection) -> None:
    con.execute("install httpfs; load httpfs; install spatial; load spatial")
    west, south, east, north = CLOSE
    inside = (
        f"bbox.xmin < {east} and bbox.xmax > {west} and bbox.ymin < {north} and bbox.ymax > {south}"
    )
    for table, theme, columns, where in [
        (
            "whole",
            "buildings/type=building",
            "id, height, num_floors, min_height, has_parts",
            "true",
        ),
        (
            "pieces",
            "buildings/type=building_part",
            "building_id as id, height, num_floors, "
            f"coalesce(min_height, min_floor * {FLOOR}) as min_height",
            "coalesce(height, num_floors) is not null",
        ),
        ("roads", "transportation/type=segment", "class, names.primary as name", ROADS),
    ]:
        con.execute(
            f"""
            create table if not exists {table} as
            select {columns}, geometry as shape
            from read_parquet({files("theme=" + theme)}) where {inside} and {where}
            """
        )


def buildings(con: duckdb.DuckDBPyConnection, roofs: np.ndarray):
    """Half the buildings have no height, so those borrow their neighbours' middle height."""
    west, south, east, north = CLOSE
    rows = con.execute(
        f"""
        with every as (
            select height, num_floors, min_height, shape from whole
            where not has_parts or id not in (select id from pieces)
            union all select height, num_floors, min_height, shape from pieces
        ),
        placed as (
            select *, coalesce(height, num_floors * {FLOOR}) as known,
                ST_X(ST_Centroid(shape)) as x, ST_Y(ST_Centroid(shape)) as y,
                ST_Area(shape) * 111200 * 69300 as area
            from every
        ),
        near as (
            select floor(x / 0.002) as gx, floor(y / 0.0013) as gy, median(known) as usual
            from placed where known is not null and min_height is null
            group by all having count(*) >= 4
        )
        select ST_AsGeoJSON(shape), x, y, coalesce(min_height, 0),
            coalesce(known, case when area < 40 then 3 else least(coalesce(usual, 8), 18) end)
        from placed left join near on gx = floor(x / 0.002) and gy = floor(y / 0.0013)
        where area > 25
        """
    ).fetchall()
    height, width, _ = roofs.shape
    for shape, x, y, low, high in rows:
        if high <= low:
            continue
        px = int(np.clip((x - west) / (east - west) * width, 1, width - 2))
        py = int(np.clip((north - y) / (north - south) * height, 1, height - 2))
        roof = roofs[py - 1 : py + 2, px - 1 : px + 2].mean((0, 1))
        # Mostly stone, tinted by the photo, so trees and shadows don't make green buildings.
        grey = roof.mean() * 0.6 + roof * 0.4
        red, green, blue = (
            (grey * 0.38 + np.array([232, 222, 205]) * 0.62).round().astype(int) // 6 * 6
        )
        about = {"h": round(high), "c": f"#{red:02x}{green:02x}{blue:02x}"}
        if low:
            about["b"] = round(low)
        yield {
            "type": "Feature",
            "tippecanoe": {"layer": "b", "minzoom": 12 if high >= 45 else 13 if high >= 13 else 14},
            "properties": about,
            "geometry": json.loads(shape),
        }


def streets(con: duckdb.DuckDBPyConnection):
    size = {"motorway": 3, "trunk": 3, "primary": 3, "secondary": 2, "tertiary": 1}
    rows = con.execute("select ST_AsGeoJSON(shape), class, name from roads").fetchall()
    for shape, kind, name in rows:
        yield {
            "type": "Feature",
            "tippecanoe": {"layer": "r", "minzoom": {3: 11, 2: 12, 1: 13}.get(size.get(kind), 14)},
            "properties": {"k": size.get(kind, 0)} | ({"n": name} if name else {}),
            "geometry": json.loads(shape),
        }


def main() -> None:
    con = duckdb.connect(sys.argv[1] if len(sys.argv) > 1 else "data/city.duckdb")
    CITY.mkdir(parents=True, exist_ok=True)
    roofs = save_photos()
    fetch(con)
    with tempfile.TemporaryDirectory() as folder:
        source = Path(folder) / "city.json"
        with source.open("w") as out:
            for feature in [*buildings(con, roofs), *streets(con)]:
                out.write(json.dumps(feature, separators=(",", ":")) + "\n")
        shutil.rmtree(CITY / "tiles", ignore_errors=True)
        subprocess.run(
            ["tippecanoe", "-q", "-P", "-Z11", "-z14", "-r1", "--no-feature-limit"]
            + ["--no-tile-size-limit", "--simplification=4", "--coalesce", "--reorder"]
            + ["-e", str(CITY / "tiles"), str(source)],
            check=True,
        )
    tiles = [p for p in (CITY / "tiles").rglob("*.pbf")]
    sizes = [p.stat().st_size / 1e3 for p in tiles]
    print(f"{len(tiles)} tiles, {sum(sizes) / 1e3:.1f} MB, largest {max(sizes):.0f} KB")


if __name__ == "__main__":
    main()
