from datetime import datetime

from bikes.live import parse

NOW = datetime(2026, 12, 1, 8, 10)


def dock(**changes):
    extra = {
        "TerminalName": "001023",
        "Installed": "true",
        "Locked": "false",
        "NbBikes": "3",
        "NbEmptyDocks": "15",
        "NbDocks": "19",
    } | changes
    return {
        "id": "BikePoints_1",
        "commonName": "River Street, Clerkenwell",
        "lat": 51.529163,
        "lon": -0.10997,
        "additionalProperties": [{"key": k, "value": v} for k, v in extra.items()],
    }


def test_matches_the_archive_shape():
    assert parse([dock()], NOW) == [
        {
            "nuid": "1",
            "name": "001023 - River Street, Clerkenwell",
            "latitude": 51.529163,
            "longitude": -0.10997,
            "bikes": 3,
            "free": 15,
            "timestamp": NOW,
        }
    ]


def test_leaves_out_closed_docks():
    assert parse([dock(Locked="true"), dock(Installed="false")], NOW) == []
