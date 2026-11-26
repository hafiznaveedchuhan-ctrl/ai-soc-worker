# spec — 12 live-wazuh
Source: INTENT.md · ADR-0014.

| ID | Requirement |
|---|---|
| FR-12-01 | `WAZUH_MODE=live` makes wazuh-mcp read alerts from the Wazuh indexer (`wazuh-alerts-*`); `fixture` (default) keeps the 40 recorded alerts. |
| FR-12-02 | The indexer is read with a dedicated read-only user (`soc_reader`); write/delete/security APIs must return 403. |
| FR-12-03 | TLS is verified against the lab CA; no verification bypass. |
| FR-12-04 | Only wazuh-mcp joins the lab network (`make up-live`); `make up`, tests, evals and CI stay offline (fixture). |
| FR-12-05 | `get_alert(id)` and `get_new_alerts(since, min_level, limit)` work in LIVE mode; errors become ToolErrors with no secrets. |
| FR-12-06 | `GET /alerts` (gateway; analyst/admin only, `user` 403) → agent `GET /v1/alerts` → wazuh-mcp; no LLM call. |
| FR-12-07 | A lab target (`make lab-up`) with sshd + Wazuh agent, enrolled and Active; it survives a rebuild as the same agent. |
| FR-12-08 | `make lab-bruteforce` and `make lab-adduser` create real alerts (sshd/PAM brute force; new user). |
| FR-12-09 | `make lab-alerts` / `make demo-live` (FREE) show the new alerts the way the app sees them. |
| FR-12-10 | Triage of a real lab alert runs end to end with masking (PAID, only after "haan"). |
