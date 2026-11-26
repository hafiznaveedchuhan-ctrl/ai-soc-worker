# VERIFY — 12 live-wazuh
Status: **filled** (Claude, real output, session 6, 2026-11-26) · Naveed verifies.
Paid this session: 3 live Triage runs = **$0.0458** (runs 1–2 withheld by the safety rules, run 3 ok).

## 0. Setup (exact commands, in this order)
```
# Docker Desktop on (Windows), then:
cd ~/ai-soc/handbook && NODE_OPTIONS="--network-family-autoselection-attempt-timeout=3000" KSOR_ALLOWED_HOSTS=localhost,127.0.0.1,host.docker.internal,localhost:8080,127.0.0.1:8080,host.docker.internal:8080 npm run serve
cd ~/ai-soc/handbook && npm run dev                                   # widget, :3000
cd ~/ai-soc/wazuh-docker/single-node && docker compose up -d          # Wazuh lab (NEVER down -v)
cd ~/ai-soc/soc-worker/backend && make up-live                        # 4 services, wazuh-mcp LIVE
cd ~/ai-soc/soc-worker/backend && make lab-up                         # lab-target (sshd + Wazuh agent)
```

## 1. Checks (command → what Naveed must see)
| # | Command | Expected |
|---|---|---|
| 1 | `cd backend && make test` | `378 passed` |
| 2 | `make lint` / `make typecheck` | `All checks passed!` / `no issues found` |
| 3 | `docker exec single-node-wazuh.manager-1 /var/ossec/bin/agent_control -l` | `001, Name: lab-target ... Active` |
| 4 | `make demo-live` (FREE) | rules 5710, 5503, **5712 (level 10)**, 5551 + "Highest-level alert id" |
| 5 | `make lab-adduser` then `make lab-alerts MINUTES=5` | rule **5902** "New user added to the system" |
| 6 | Browser https://localhost (admin / SecretPassword) → Threat Hunting → Events → `agent.name:lab-target` | the same alerts |
| 7 | `curl -s http://127.0.0.1:8000/alerts` | `{"detail":"missing bearer token"}` 401 (staff token → 200) |
| 8 | Widget → Triage tab (admin login) → "Recent lab alerts" list (handbook PR #33) → click the 5712 row (fills the id only) → Triage (**PAID, ~$0.016, 2–4 min**) | a note like §4.3 |

## 2. Edge cases to try
- Stop the Wazuh lab (`docker compose stop` in single-node) → `make lab-alerts` / `/alerts` → 502 "alerts unavailable".
- Start `npm run serve` WITHOUT `KSOR_ALLOWED_HOSTS` → container gets 421 → Triage is withheld (no citations). See §4.4.
- `make up` (fixture mode) → `/alerts` lists the recorded EV alerts; the lab is not needed.

## 3. Break it on purpose
- `docker compose -f lab/compose.yaml down -v` deletes the key volume → the rebuilt agent must re-enroll; the manager
  may refuse the same name for up to 1 h. Undo: wait, or keep the volume (never `-v`).
- Put `citations: ["not in this record"]` with verdict TP in a test → `a verdict or escalation needs at least one KSOR
  citation` (test `test_absence_phrase_alone_still_needs_a_real_citation_for_a_verdict`).

## 4. Real output captured by Claude
### 4.1 Tests
```
378 passed, 3 warnings in 20.02s
All checks passed!   149 files already formatted   Success: no issues found in 110 source files
```
### 4.2 Live alerts (`make lab-alerts MINUTES=30`, 2026-11-26 ~06:50Z)
```
Alerts in the last 30 min: 41
   23 x rule 5710  level 5  lab-target     sshd: Attempt to login using a non-existent user
   11 x rule 5503  level 5  lab-target     PAM: User login failed.
    2 x rule 503   level 3  lab-target     Wazuh agent started.
    1 x rule 502   level 3  wazuh.manager  Wazuh server started.
    1 x rule 5712  level 10 lab-target     sshd: brute force trying to get access to the system. Non existent user.
    1 x rule 5551  level 10 lab-target     PAM: Multiple failed logins in a small period of time.
    1 x rule 5901  level 8  lab-target     New group added to the system.
    1 x rule 5902  level 8  lab-target     New user added to the system.
Highest-level alert id (use it for Triage): 1795675687.6788
```
Rebuild check: after `make lab-up` recreated the container (key volume seeded), agent 001 `lab-target` was Active
again and logcollector showed `Analyzing file: '/var/log/auth.log'`.

### 4.3 Live Triage, run 3 (agent-service `/v1/triage`, alert 1795675687.6788): status **ok**, 213 s, $0.0160, 15 LLM calls
```
Alert ID:        1795675687.6788          Rule: 5712 (level 10)
Summary:         Multiple 'Failed password for invalid user <USER-1>' SSH attempts from <IP-2> within ~10s.
                 Behaviour consistent with SSH brute-force/password-guessing (T1110). ...
Evidence:        rule 5712 description — knowledge/wazuh/sshd-rules-reference
                 repeated failures from one source = brute force — knowledge/playbooks/brute-force
                 <IP-2> is private (172.16.0.0/12) — from the alert's ip_context
MITRE ATT&CK:    T1110
Handbook:        knowledge/wazuh/sshd-rules-reference, knowledge/linux-auth/ssh-invalid-user,
                 knowledge/playbooks/brute-force, knowledge/rules-map/severity-model,
                 knowledge/rules-map/escalation-policy, knowledge/mitre/t1110-brute-force,
                 knowledge/mitre/t1110-001-password-guessing
Verdict (suggested): TP — next checks: owner of <IP-2>; other hosts targeted; any later successful login;
                 confirm <USER-1> does not exist; correlate with IDS / asset inventory.
Confidence:      0.70 (high)    Severity: High    Escalate: no
Final decision: human analyst
```
Masking: `lab-target`→`<HOST-1>`, `admin`→`<USER-1>`, `172.19.0.7`→`<IP-2>`; no raw value in the note. No ticket.
AbuseIPDB was not called: `<IP-2>` is private.

### 4.4 Runs 1–2 (withheld, the safety rules worked)
- Run 1 ($0.0153): the model wrote `"not in this record"` into `citations` twice → note withheld.
  Fix: TriageNote drops that phrase; the prompt says citations hold only stable_ids (+2 tests).
- Run 2 ($0.0145): `a verdict or escalation needs at least one KSOR citation` twice → withheld.
  Root cause: the handbook MCP answered the container with **421** (`npm run serve` was started without
  `KSOR_ALLOWED_HOSTS`). After Naveed restarted it with the full command, run 3 passed.
- Follow-up (not done): when the handbook is unreachable the user text should say "handbook unavailable",
  not a generic "template rules" message.

### 4.5 Not verified by Claude
- `GET /alerts` with a real staff token and Triage clicked in the widget: needs Naveed's Auth0 login (§1 rows 7–8).
- Ledger: the Docker agent keeps its own ledger (`AGENT_LEDGER_PATH`, now $0.111 total); the host ledger stays $2.56.

## 5. Naveed's verdict
_(verified / changes needed + notes)_
