"""Where alerts come from: recorded fixtures (evals, CI) or the LIVE Wazuh indexer (ADR-0014)."""

import json
from datetime import datetime
from pathlib import Path
from typing import Any, Protocol

import httpx
from soc_shared.models import WazuhAlert


class AlertSource(Protocol):
    def get(self, alert_id: str) -> WazuhAlert | None: ...

    def since(self, since: datetime, min_level: int) -> list[WazuhAlert]: ...


class FixtureSource:
    """Reads every *.json in a folder once (the 40 eval alerts by default). Read-only."""

    def __init__(self, folder: Path) -> None:
        self._alerts: dict[str, WazuhAlert] = {}
        for path in sorted(folder.glob("*.json")):
            alert = WazuhAlert.model_validate(json.loads(path.read_text(encoding="utf-8")))
            self._alerts[alert.id] = alert
        if not self._alerts:
            raise FileNotFoundError(f"no alert fixtures in {folder}")

    def __len__(self) -> int:
        return len(self._alerts)

    def get(self, alert_id: str) -> WazuhAlert | None:
        return self._alerts.get(alert_id)

    def since(self, since: datetime, min_level: int) -> list[WazuhAlert]:
        hits = [
            a for a in self._alerts.values() if a.timestamp >= since and a.rule.level >= min_level
        ]
        return sorted(hits, key=lambda a: a.timestamp)


class IndexerError(RuntimeError):
    """The live indexer could not answer (auth, network, query). The message holds no secrets."""


class LiveSource:
    """READ-ONLY reader of the Wazuh indexer `wazuh-alerts-*` (ADR-0014).

    Uses a dedicated read-only user (role soc_alerts_read: read on wazuh-alerts-*). Never writes.
    Query shapes follow the OpenSearch _search API (term, range, sort), checked against the live
    Wazuh 4.14.10 lab indexer on 2026-11-23.
    """

    MAX_SIZE = 100

    def __init__(
        self,
        url: str,
        user: str,
        password: str,
        ca: str = "",
        index: str = "wazuh-alerts-*",
        timeout_s: float = 15.0,
        http: httpx.Client | None = None,
    ) -> None:
        if not user or not password:
            raise ValueError("live mode needs WAZUH_INDEXER_USER and WAZUH_INDEXER_PASSWORD")
        self._index = index
        self._http = http or httpx.Client(
            base_url=url.rstrip("/"),
            auth=(user, password),
            verify=ca or True,
            timeout=timeout_s,
        )

    def _search(self, body: dict[str, Any]) -> list[dict[str, Any]]:
        try:
            r = self._http.post(f"/{self._index}/_search", json=body)
        except httpx.HTTPError as exc:
            raise IndexerError(f"indexer unreachable ({type(exc).__name__})") from exc
        if r.status_code in (401, 403):
            raise IndexerError(f"indexer refused the read-only user (HTTP {r.status_code})")
        if r.status_code != 200:
            raise IndexerError(f"indexer search failed (HTTP {r.status_code})")
        hits: list[dict[str, Any]] = r.json().get("hits", {}).get("hits", [])
        return [h["_source"] for h in hits if isinstance(h.get("_source"), dict)]

    def get(self, alert_id: str) -> WazuhAlert | None:
        rows = self._search({"size": 1, "query": {"term": {"id": alert_id}}})
        return WazuhAlert.model_validate(rows[0]) if rows else None

    def since(self, since: datetime, min_level: int) -> list[WazuhAlert]:
        body = {
            "size": self.MAX_SIZE,
            "sort": [{"timestamp": {"order": "desc"}}],  # newest first, then reversed below
            "query": {
                "bool": {
                    "filter": [
                        {"range": {"timestamp": {"gte": since.isoformat()}}},
                        {"range": {"rule.level": {"gte": min_level}}},
                    ]
                }
            },
        }
        return [WazuhAlert.model_validate(r) for r in reversed(self._search(body))]
