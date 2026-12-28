import json

import pyarrow as pa
import pyarrow.parquet as pq
import pytest

from bikes import archive


def parquet_bytes(tmp_path, **columns):
    path = tmp_path / "made.parquet"
    pq.write_table(pa.table(columns), path)
    return path.read_bytes()


GOOD = dict(
    nuid=["1"], name=["a"], latitude=[51.5], longitude=[-0.1], bikes=[2], free=[3], timestamp=[0]
)


def fake_site(monkeypatch, body):
    calls = []

    def get(url):
        calls.append(url)
        if url.endswith("/2026/"):
            names = [
                "202601-santander-cycles-stats.parquet",
                "202601-santander-cycles-mk-milton-keynes-stats.parquet",
            ]
            return json.dumps([{"name": n, "size": len(body)} for n in names]).encode()
        return body

    monkeypatch.setattr(archive, "_get", get)
    return calls


def test_downloads_london_only_and_only_once(tmp_path, monkeypatch):
    calls = fake_site(monkeypatch, parquet_bytes(tmp_path, **GOOD))
    for _ in range(2):
        paths = archive.download(tmp_path / "raw", 2026, 2026)
    assert [p.name for p in paths] == ["202601-santander-cycles-stats.parquet"]
    assert sum(c.endswith(".parquet") for c in calls) == 1


def test_rejects_a_file_with_missing_columns(tmp_path, monkeypatch):
    fake_site(monkeypatch, parquet_bytes(tmp_path, nuid=["1"]))
    with pytest.raises(ValueError, match="missing columns"):
        archive.download(tmp_path / "raw", 2026, 2026)
    assert not list((tmp_path / "raw").glob("*.parquet"))
