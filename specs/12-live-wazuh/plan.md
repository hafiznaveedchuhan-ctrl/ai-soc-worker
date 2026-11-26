# plan — 12 live-wazuh
Source: spec.md · ADR-0014.

## Files
- `services/wazuh-mcp/src/wazuh_mcp/sources.py`: `LiveSource` (httpx, basic auth, CA-verified TLS; term `id`,
  range `timestamp` + `rule.level`); `settings.py`: `WAZUH_INDEXER_{URL,USER,PASSWORD,CA}`; `server.py`: ToolErrors.
- `compose.live.yaml` + `make up-live`: wazuh-mcp joins `single-node_default`, mounts the lab CA read-only.
- `agent-service`: `deps.McpWazuh.list_new`, `GET /v1/alerts`; `api-gateway`: `GET /alerts` (soc_staff).
- `lab/`: `Dockerfile.target`, `target-entrypoint.sh` (auth.log localfile, syslog sshd, key volume),
  `compose.yaml` (lab-target + one-shot lab-attacker), `show_alerts.py`; Makefile `lab-*`, `demo-live`.
- Fix found live: `TriageNote` drops "not in this record" from `citations`; the triage prompt says citations
  hold only stable_ids.

## Docs checked (CLAUDE.md rule)
- OpenSearch `_search` query DSL (`term`, `range`, `sort`, `size`) and the Security plugin REST API
  (`/_plugins/_security/api/{internalusers,roles,rolesmapping}`) — used in session 5 for `LiveSource` and `soc_reader`.
- httpx `Client(auth=..., verify=<ca path>)` and `MockTransport` for the offline tests.
- Wazuh 4.14 agent: `<localfile>` with `log_format syslog` (verified live: logcollector "Analyzing file:
  '/var/log/auth.log'"). The authd re-enrollment default (`force`, 1 h) is from Wazuh 4.x knowledge, NOT re-checked
  in the docs; the manager's `<auth>` block has no `<force>` override. The key volume avoids depending on it.
- Pydantic v2 `field_validator(mode="before")` for the citations clean-up.
