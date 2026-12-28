"""Read current bike counts from TfL's live feed. Powered by TfL Open Data."""

import json
import urllib.request
from datetime import UTC, datetime

URL = "https://api.tfl.gov.uk/BikePoint"
# TfL refuses Python's default client name, so say what this is.
HEADERS = {"User-Agent": "bikes/0.1"}


def parse(payload: list[dict], read_at: datetime) -> list[dict]:
    """One row per dock, in the same shape as the archive."""
    rows = []
    for dock in payload:
        extra = {p["key"]: p["value"] for p in dock["additionalProperties"]}
        if extra.get("Installed") != "true" or extra.get("Locked") == "true":
            continue
        rows.append(
            {
                "nuid": dock["id"].removeprefix("BikePoints_"),
                "name": f"{extra['TerminalName']} - {dock['commonName']}",
                "latitude": dock["lat"],
                "longitude": dock["lon"],
                "bikes": int(extra["NbBikes"]),
                "free": int(extra["NbEmptyDocks"]),
                "timestamp": read_at,
            }
        )
    return rows


def read() -> list[dict]:
    request = urllib.request.Request(URL, headers=HEADERS)
    with urllib.request.urlopen(request, timeout=60) as response:
        return parse(json.load(response), datetime.now(UTC).replace(tzinfo=None))
