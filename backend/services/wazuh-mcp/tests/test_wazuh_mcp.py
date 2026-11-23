"""FR-03-01…05 — wazuh-mcp over an in-memory MCP client (no network)."""

import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from mcp import Client
from wazuh_mcp.server import build_server, source_from
from wazuh_mcp.settings import DEFAULT_FIXTURES, WazuhMcpSettings
from wazuh_mcp.sources import FixtureSource, LiveSource

pytestmark = pytest.mark.anyio
SOURCE = FixtureSource(DEFAULT_FIXTURES)


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


def test_fixture_source_loads_the_40_eval_alerts() -> None:
    assert len(SOURCE) == 40
    assert SOURCE.get("EV-A001") is not None and SOURCE.get("nope") is None


def test_empty_folder_fails_loudly(tmp_path: Path) -> None:
    with pytest.raises(FileNotFoundError):
        FixtureSource(tmp_path)


def test_live_mode_needs_the_read_only_user() -> None:
    with pytest.raises(ValueError, match="WAZUH_INDEXER_USER"):
        source_from(WazuhMcpSettings(mode="live"))


# ------------------------------------------------------------------ LIVE source (ADR-0014), offline
LIVE_DOC = {  # shape of a real wazuh-alerts-4.x _source (lab, 2026-11-23), values made up
    "id": "1795408781.0",
    "timestamp": "2026-11-23T05:59:41.123+0000",
    "rule": {
        "id": "5710",
        "level": 5,
        "description": "sshd: Attempt to login using a non-existent user",
        "mitre": {"id": ["T1110"]},
    },
    "agent": {"id": "001", "name": "lab-target", "ip": "172.30.0.10"},
    "location": "/var/log/auth.log",
    "data": {"srcip": "172.30.0.20", "srcuser": "admin"},
    "full_log": "Failed password for invalid user admin from 172.30.0.20 port 4242 ssh2",
}


def _live(handler: Any) -> LiveSource:
    import httpx

    http = httpx.Client(base_url="https://idx:9200", transport=httpx.MockTransport(handler))
    return LiveSource("https://idx:9200", "soc_reader", "pw", http=http)


def _hits(*docs: dict[str, Any]) -> dict[str, Any]:
    return {"hits": {"total": {"value": len(docs)}, "hits": [{"_source": d} for d in docs]}}


def test_live_get_queries_by_id_and_maps_the_alert() -> None:
    import httpx

    seen: list[Any] = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append((req.method, req.url.path, json.loads(req.content)))
        return httpx.Response(200, json=_hits(LIVE_DOC))

    a = _live(handler).get("1795408781.0")
    assert a is not None and a.id == "1795408781.0" and a.rule.level == 5
    assert a.timestamp.utcoffset() is not None  # "+0000" normalised
    method, path, body = seen[0]
    assert (method, path) == ("POST", "/wazuh-alerts-*/_search")
    assert body["query"] == {"term": {"id": "1795408781.0"}}


def test_live_get_not_found_is_none() -> None:
    import httpx

    assert _live(lambda r: httpx.Response(200, json=_hits())).get("nope") is None


def test_live_since_filters_level_and_time_oldest_first() -> None:
    import httpx

    newer = {**LIVE_DOC, "id": "2.0", "timestamp": "2026-11-23T06:00:00.000+0000"}
    bodies: list[Any] = []

    def handler(req: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(req.content))
        return httpx.Response(200, json=_hits(newer, LIVE_DOC))  # indexer returns newest first

    out = _live(handler).since(datetime(2026, 11, 23, tzinfo=UTC), 5)
    assert [a.id for a in out] == ["1795408781.0", "2.0"]
    f = bodies[0]["query"]["bool"]["filter"]
    assert {"range": {"rule.level": {"gte": 5}}} in f
    assert f[0]["range"]["timestamp"]["gte"].startswith("2026-11-23")


@pytest.mark.parametrize("code", [401, 403, 500])
def test_live_errors_become_indexer_errors_without_secrets(code: int) -> None:
    import httpx
    from wazuh_mcp.sources import IndexerError

    with pytest.raises(IndexerError) as e:
        _live(lambda r: httpx.Response(code, json={})).get("x")
    assert "pw" not in str(e.value) and str(code) in str(e.value)


def test_live_network_error_is_an_indexer_error() -> None:
    import httpx
    from wazuh_mcp.sources import IndexerError

    def handler(req: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("boom")

    with pytest.raises(IndexerError, match="unreachable"):
        _live(handler).since(datetime(2026, 11, 23, tzinfo=UTC), 3)


def test_settings_from_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("WAZUH_PORT", "9101")
    assert WazuhMcpSettings().port == 9101


async def test_tool_surface() -> None:
    async with Client(build_server(SOURCE)) as client:
        tools = (await client.list_tools()).tools
    assert sorted(t.name for t in tools) == ["get_alert", "get_new_alerts"]
    for t in tools:
        assert t.annotations is not None
        assert t.annotations.read_only_hint is True and t.annotations.destructive_hint is False


async def test_get_alert_round_trips_every_alert() -> None:
    async with Client(build_server(SOURCE)) as client:
        for aid in [f"EV-A{i:03d}" for i in range(1, 41)]:
            result = await client.call_tool("get_alert", {"alert_id": aid})
            assert not result.is_error, aid
            assert result.structured_content is not None
            assert result.structured_content["id"] == aid


@pytest.mark.parametrize("bad", ["EV-A999", "../etc/passwd", "x" * 65, "a b"])
async def test_get_alert_errors(bad: str) -> None:
    async with Client(build_server(SOURCE)) as client:
        result = await client.call_tool("get_alert", {"alert_id": bad})
    assert result.is_error


async def test_get_new_alerts_filters_orders_and_caps() -> None:
    async with Client(build_server(SOURCE)) as client:
        result = await client.call_tool(
            "get_new_alerts", {"since": "2026-11-11T00:00:00Z", "min_level": 10, "limit": 5}
        )
    data = result.structured_content
    assert data is not None and data["count"] == 5
    times = [a["timestamp"] for a in data["alerts"]]
    assert times == sorted(times)
    assert all(a["rule_level"] >= 10 for a in data["alerts"])
    cutoff = datetime(2026, 11, 11, tzinfo=UTC)
    newest = sorted(a.timestamp for a in SOURCE.since(cutoff, 10))[-1]
    assert times[-1].startswith(newest.strftime("%Y-%m-%dT%H:%M"))


@pytest.mark.parametrize(
    ("args", "ok"),
    [
        ({"min_level": 16}, False),
        ({"limit": 0}, False),
        ({"limit": 101}, False),
        ({"limit": 100}, True),
    ],
)
async def test_get_new_alerts_limits(args: dict[str, int], ok: bool) -> None:
    async with Client(build_server(SOURCE)) as client:
        result = await client.call_tool("get_new_alerts", {"since": "2020-01-01T00:00:00Z", **args})
    assert result.is_error is (not ok)
