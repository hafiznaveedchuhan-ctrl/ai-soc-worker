# tasks — 12 live-wazuh
Status: **approved** (Naveed, N3 plan, session 5) · Plan: ./plan.md
Legend: [x] done · ⬆ = commit + push (merged-branch guard first)

| ID | Task | Satisfies | Done when |
|---|---|---|---|
| [x] T12-01 | Repair/start the Wazuh lab; create `soc_reader` + role + mapping | FR-12-02 | search 200, write 403 |
| [x] T12-02 | `LiveSource` + settings + 7 offline tests ⬆ (a41c3c4) | FR-12-01/03/05 | tests pass |
| [x] T12-03 | `compose.live.yaml` + `make up-live`; live read of 100 alerts | FR-12-04 | live check ok |
| [x] T12-04 | `GET /alerts` → `/v1/alerts` → `get_new_alerts` + tests ⬆ (9c4f86b) | FR-12-06 | tests pass |
| [x] T12-05 | Lab target container + `make lab-*` ⬆ (cd9d380) | FR-12-07/08 | agent Active |
| [x] T12-06 | Fix: attacker ssh line split; agent reads auth.log; sshd via syslog ⬆ (b541edd) | FR-12-08 | 5712 alert seen |
| [x] T12-07 | Key volume (rebuild keeps agent 001); `make lab-alerts`, `make demo-live` | FR-12-07/09 | rebuilt + Active |
| [x] T12-08 | Fix found in live Triage: citations clean-up + prompt line + 2 tests | FR-12-10 | tests pass |
| [x] T12-09 | Live Triage of the 5712 alert (PAID, "haan" 2026-11-26) | FR-12-10 | see VERIFY |
| [x] T12-10 | ADR-0014, SDD files, VERIFY, progress, PHR-0019, PR ⬆ | — | PR open |
| [x] T12-11 | Handbook prompt written (`specs/HANDBOOK-ALERTS-PROMPT.txt`); widget built in handbook PR #33 (`feat/07-lab-alerts`, mocked tests unit 14/14, e2e 32+1 skip) | FR-12-06 | done (handbook) |
