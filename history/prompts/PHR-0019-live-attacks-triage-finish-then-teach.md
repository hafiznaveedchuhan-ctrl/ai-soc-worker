# PHR-0019 — Live lab attacks, live Triage "haan", "finish everything, then teach me"
- Date: 2026-11-26 · Session: 6 · Stage: implement + verify
- Feature: 12 live-wazuh · Model: claude-opus-5-5

## Prompts (condensed, Roman Urdu)
1. "make up error de raha hai… 4 container phir bhi chal rahe… lab ke logs successful kyun" (+ 3 screenshots in docs/notes).
2. "chalao" (run the lab attacks).
3. "haan, triage chalain… pehle aap khud complete test karlo, sare result successfully, jo kami hai poori karo,
   repo mein push karo, phir teacher ban kar baby steps mein sikhao… is baat ko memorize karlo".
4. "kya humne 100% kaam complete kar liya hai?"
5. "haan, handbook server restart kar diya" (after the 421 diagnosis).

## Response summary
- `make up` error: a stray `cd` typed at the top of `backend/compose.yaml` → restored.
- Found and fixed 3 lab bugs: the attacker ssh line was split by YAML (0 logins); the Debian 12 agent did not read
  auth.log and `sshd -e` lines lacked the syslog header; a rebuilt lab-target could not re-enroll (key volume added).
- Live alerts: 5710 ×23, 5503 ×11, 5712 (L10), 5551 (L10), 5902 (L8). New FREE `make lab-alerts`, `make demo-live`.
- Live Triage (paid, "haan"): run 1 withheld ("not in this record" in citations → fix + tests); run 2 withheld
  (handbook 421, served without KSOR_ALLOWED_HOSTS); run 3 ok (TP, High, T1110, 7 citations). Total $0.0458.
- Docs: ADR-0014, specs/12-live-wazuh (INTENT/spec/plan/tasks/VERIFY), specs/HANDBOOK-ALERTS-PROMPT.txt (Naveed gave it
  to the handbook session). Memory: finish-then-teach.
- "100%?" → no, ~90%: Neon not wired into the Docker gateway, widget alert list (handbook, in progress), production
  deploy, triage recall 8/21, key rotation.

## Files
backend/compose.yaml (restored), backend/lab/{compose.yaml,target-entrypoint.sh,show_alerts.py}, backend/Makefile,
soc_shared/models/note.py + test, agent_service/agents_build.py, ADR-0014, specs/12-live-wazuh/*, progress.md.
Commits: b541edd, fdb3d3f, + the VERIFY/progress commit.

## Follow-ups
- Naveed: verify VERIFY.md §1 rows 7–8 in the widget; merge the PR; rotate keys.
- Claude: teach the whole system in baby steps (next); "handbook unavailable" user text; Neon for Docker.
