# ADR-0014 — LIVE Wazuh: wazuh-mcp reads the lab indexer read-only; a lab target makes real alerts
- Status: **Accepted** (Naveed's N3 choices, session 5, 2026-11-21/23) · Feature 12 live-wazuh

## Context
Until feature 12, wazuh-mcp served 40 recorded alerts (EV-A001…040, "fixture mode"). The final task (N3) was to
triage REAL alerts from the local Wazuh lab (`../wazuh-docker/single-node`: manager, indexer, dashboard), without
breaking the handbook invariant "read-only everywhere; never write to Wazuh/SIEM".

Three questions needed a choice:
1. **How to read alerts:** the Wazuh manager API (:55000), or the indexer (:9200, OpenSearch) where alerts are stored.
2. **Which identity:** the lab `admin` user, or a dedicated read-only user.
3. **Where alerts come from:** the lab had only old alerts; we needed a way to create fresh ones on demand.

## Decision
1. **Read the indexer** (`wazuh-alerts-*`, OpenSearch `_search`) from `LiveSource` in wazuh-mcp. Alerts live there
   with all fields; the manager API is for agents and config, not alert history.
2. **A dedicated user `soc_reader`** with role `soc_alerts_read`: read + search on `wazuh-alerts-*` ONLY.
   Verified: search 200; write, delete and the security index 403. The lab `admin` was used once, only to create it.
3. **TLS stays fully verified.** The indexer certificate is issued for the name `wazuh.indexer`, not `127.0.0.1`.
   So in LIVE mode wazuh-mcp joins the lab Docker network (`single-node_default`) and calls
   `https://wazuh.indexer:9200` with the lab CA (`backend/lab/certs/root-ca.pem`, gitignored). No `verify=False`.
4. **Only wazuh-mcp joins the lab network** (`compose.live.yaml`, `make up-live`). The gateway, agent-service and
   enrichment-mcp stay on our `soc` network. Fixture mode (`make up`) is unchanged; tests, evals and CI stay offline.
5. **A lab target container** (`backend/lab/`, `make lab-up`): Debian + sshd + rsyslog + the official Wazuh agent
   4.14.10, enrolled to the lab manager as `lab-target`. `make lab-bruteforce` (12 wrong SSH passwords from a one-shot
   attacker container) and `make lab-adduser` create real alerts. It publishes no ports and lives only on the lab
   network. Its enrollment key is kept in the volume `lab-target-keys`, so a rebuild stays agent 001 (the manager
   refuses a same-name re-enrollment for 1 h).
6. **Secrets:** `WAZUH_INDEXER_{URL,USER,PASSWORD,CA}` in `backend/.env` (names only in `.env.example`).

## Consequences
- Real alerts reach Triage: the same masking (IP/user/host → tokens) runs before any LLM call.
- `GET /alerts` (gateway, analyst/admin) lists recent alerts with no LLM cost; the widget can show them.
- LIVE mode needs the lab running first (`docker compose up -d` in `../wazuh-docker/single-node`), else wazuh-mcp
  returns a ToolError (502 at the gateway). Fixture mode never depends on the lab.
- The lab CA copy must be readable by uid 10001 (chmod 644), and must be re-copied if the lab regenerates its certs.
- Live checks (2026-11-26): rules 5710 ×23, 5503 ×11, 5712 brute force (L10), 5551 (L10), 5902 new user (L8).
