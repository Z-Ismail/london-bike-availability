"""Make the map behind the docks: a satellite photo of London, and the streets that go over it.

The photo is Copernicus Sentinel-2, taken on 25 May 2026. The streets are from Overture Maps, which
includes OpenStreetMap.
"""

import collections
import json
import re
import sys
import urllib.parse
import urllib.request
from pathlib import Path

import duckdb
import numpy as np
import rasterio
from PIL import Image, ImageEnhance, ImageFilter
from rasterio.transform import from_origin
from rasterio.warp import Resampling, reproject
from shapely import wkb
from shapely.affinity import affine_transform
from shapely.geometry import MultiLineString, box
from shapely.ops import linemerge

RELEASE = "2026-12-16.0"
BUCKET = "https://overturemaps-us-west-2.s3.amazonaws.com/"
SITE = Path(__file__).parent.parent / "site"

# The page uses the same numbers to place docks: see `place` in site/map.js.
WEST, NORTH = -0.2425, 51.5535
PER_LON, PER_LAT = 69300 * 0.15, 111200 * 0.15
WIDTH, HEIGHT = 2600, 1735

PHOTO = (
    "/vsicurl/https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/30/U/XC/2026/5/"
    "S2C_30UXC_20260525_0_L2A/TCI.tif"
)
ROADS = """
    subtype = 'road' and class in ('motorway', 'trunk', 'primary', 'secondary', 'tertiary',
        'residential', 'unclassified', 'living_street', 'pedestrian')
"""
WEIGHT = {
    "motorway": "main",
    "trunk": "main",
    "primary": "main",
    "secondary": "big",
    "tertiary": "mid",
}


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


def photo() -> None:
    """The same photo twice: as taken, and darkened for when it is night in London."""
    pixels = np.zeros((3, HEIGHT, WIDTH), np.uint8)
    with rasterio.open(PHOTO) as source:
        reproject(
            rasterio.band(source, [1, 2, 3]),
            pixels,
            dst_transform=from_origin(WEST, NORTH, 1 / PER_LON, 1 / PER_LAT),
            dst_crs="EPSG:4326",
            resampling=Resampling.lanczos,
        )
    image = Image.fromarray(pixels.transpose(1, 2, 0)).filter(ImageFilter.UnsharpMask(1.2, 60, 2))
    bright = 255 * (np.asarray(image) / 255) ** 0.72
    day = Image.fromarray(bright.clip(0, 255).astype(np.uint8))
    day.save(SITE / "data" / "day.webp", quality=62, method=6)
    grey = np.asarray(ImageEnhance.Color(image).enhance(0.45)) / 255
    dark = 255 * (grey**1.15 * [0.30, 0.38, 0.58] + [0.018, 0.03, 0.06])
    Image.fromarray(dark.clip(0, 255).astype(np.uint8)).save(
        SITE / "data" / "night.webp", quality=55, method=6
    )


def fetch(con: duckdb.DuckDBPyConnection) -> None:
    con.execute("install httpfs; load httpfs; install spatial; load spatial")
    east, south = WEST + WIDTH / PER_LON, NORTH - HEIGHT / PER_LAT
    con.execute(
        f"""
        create table if not exists roads as
        select class, ST_AsWKB(geometry) as shape
        from read_parquet({files("theme=transportation/type=segment")})
        where bbox.xmin < {east} and bbox.xmax > {WEST}
            and bbox.ymin < {NORTH} and bbox.ymax > {south} and {ROADS}
        """
    )


def parts(shape):
    return getattr(shape, "geoms", [shape])


def path(points) -> str:
    """Half-pixel steps, each written as the distance from the last point."""
    steps = [(round(x * 2), round(y * 2)) for x, y in points]
    steps = [p for i, p in enumerate(steps) if i == 0 or p != steps[i - 1]]
    if len(steps) < 2:
        return ""
    moves = [(b[0] - a[0], b[1] - a[1]) for a, b in zip(steps, steps[1:], strict=False)]
    text = " ".join(f"{x} {y}" for x, y in moves).replace(" -", "-")
    return f"M{steps[0][0]} {steps[0][1]}l{text}"


def draw(con: duckdb.DuckDBPyConnection) -> str:
    to_map = [PER_LON, 0, 0, -PER_LAT, -WEST * PER_LON, NORTH * PER_LAT]
    frame = box(0, 0, WIDTH, HEIGHT)
    roads = collections.defaultdict(list)
    for kind, raw in con.execute("select class, shape from roads").fetchall():
        shape = affine_transform(wkb.loads(bytes(raw)), to_map)
        if shape.intersects(frame):
            roads[WEIGHT.get(kind, "small")].append(shape)

    def lines(kind, colour, width, shortest):
        flat = [p for s in roads[kind] for p in parts(s) if p.geom_type == "LineString"]
        whole = linemerge(MultiLineString(flat)).intersection(frame).simplify(0.5)
        d = "".join(
            path(p.coords)
            for p in parts(whole)
            if p.geom_type == "LineString" and p.length > shortest
        )
        return f'<path d="{d}" stroke="{colour}" stroke-width="{width}"/>'

    # The page swaps #lane and #road for its day or night colours.
    return "".join(
        [
            f'<svg xmlns="http://www.w3.org/2000/svg" width="{WIDTH}" height="{HEIGHT}" ',
            f'viewBox="0 0 {WIDTH * 2} {HEIGHT * 2}">',
            '<g fill="none" stroke-linecap="round" stroke-linejoin="round">',
            lines("small", "#lane", 2, 9),
            lines("mid", "#lane", 3.2, 3),
            lines("big", "#road", 4, 2),
            lines("main", "#road", 5.4, 2),
            "</g></svg>",
        ]
    )


def outside() -> list[str]:
    docks = json.loads((SITE / "data" / "docks.json").read_text())["docks"]
    return [
        d["name"]
        for d in docks
        if not 0 < (d["lon"] - WEST) * PER_LON < WIDTH
        or not 0 < (NORTH - d["lat"]) * PER_LAT < HEIGHT
    ]


if __name__ == "__main__":
    con = duckdb.connect(sys.argv[1] if len(sys.argv) > 1 else "data/map.duckdb")
    photo()
    fetch(con)
    svg = draw(con)
    (SITE / "data" / "streets.svg").write_text(svg)
    print(f"{len(svg) / 1e6:.2f} MB of streets, docks off the map: {outside() or 'none'}")
