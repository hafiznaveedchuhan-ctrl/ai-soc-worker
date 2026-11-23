# AI-SOC Project — Complete Learning Notes
Owner: Hafiz Naveed Uddin (human:naveed) · Written with Claude Code · Version 2026-11-23
Projects: soc-worker (backend) · handbook (frontend + KSoR) · wazuh-docker (SIEM lab)

## 1. Introduction aur Goal
### 1.1 Ye project kya hai?
- Ek **AI SOC Triage Copilot**: SOC (Security Operations Center) ke L1 analyst ka AI madadgar.
- SIEM (Wazuh) mein alert aata hai → AI us alert ki **jaanch (triage)** karta hai → ek **triage note** banata hai → **insaan (analyst) faisla** karta hai: Approve / Change / Escalate.
- Saath mein ek **SOC Handbook** (KSoR = Knowledge System of Record) hai: governed, cited SOC L1 guidance. AI har jawab ke saath handbook ke page ka hawala (citation) deta hai.

### 1.2 Goal (asal maqsad)
1. Wazuh lab mein asli alert bane.
2. AI worker us alert ko padhe, handbook se playbook dekhe, IP reputation check kare.
3. AI ek cited note banaye (verdict, severity, escalation).
4. Analyst widget mein note dekh kar faisla kare. **AI sirf suggest karta hai, faisla insaan karta hai.**
5. Har cheez database mein record ho (notes, decisions, audit, LLM usage).

### 1.3 Method
- **Spec-Driven Development (SDD)** + **10-80-10**: Naveed Intent likhta hai (10%) → Claude banata hai (80%) → Naveed verify karta hai (10%). Zimmedari 100% Naveed ki.
- Har feature: INTENT → spec → plan → tasks → approval → code (tests pehle) → VERIFY → PR → Naveed merge.
- Har bada faisla ek **ADR** (Architecture Decision Record) mein likha jata hai.

## 2. Bara Naqsha (Big Picture)
```
Browser :3000 (handbook site + widget)
   --Sign in--> Auth0 (cloud) --token (JWT, role)--> browser
   --request + token--> :8000 api-gateway   (sirf ye port bahar khula hai)
        --> :8100 agent-service  (AI worker; OpenAI ko sirf MASKED data)
              --> :8080 handbook MCP (KSoR search; handbook ka Neon + pgvector)
              --> :8101 wazuh-mcp --> Wazuh indexer :9200 (read-only user soc_reader)
              --> :8102 enrichment-mcp --> AbuseIPDB (internet; sirf public IP)
        <-- note/jawab -- gateway: DB mein save + analyst ke liye unmask
   <-- jawab (SSE stream / JSON) -- widget
```

## 3. Teen Folders — kaun kya, kis ka kaam
| Folder | Kya hai | Kis ne banaya / chalaya |
|---|---|---|
| ~/ai-soc/handbook | Frontend: Next.js static site (141 pages) + chat widget + Auth0 login. Saath mein KSoR MCP server (npm run serve) jo handbook ke chunks (Neon + pgvector + OpenAI embeddings) mein search karta hai | Handbook ka apna Claude session |
| ~/ai-soc/soc-worker | Backend: 4 microservices (gateway, agent, wazuh-mcp, enrichment-mcp), evals, lab target | Is (soc-worker) Claude session ne |
| ~/ai-soc/wazuh-docker | SIEM lab: Wazuh ke 3 containers (manager, indexer, dashboard), Wazuh company ki taiyar images | Wazuh ka open-source repo; hum sirf chalate hain |

Naveed ka usool (2026-11-21): soc-worker aur handbook **ek hi system** hain; dono Claude sessions mil kar poora ai-soc environment (Wazuh lab samet) sambhalte hain.

## 4. Handbook mein kya bana (handbook sessions)
- Static site, 141 stable pages, live: https://ai-soc-handbook.vercel.app
- KSoR MCP: `npm run serve` → http://127.0.0.1:8080/mcp (Neon pgvector, OpenAI embeddings, evals 80/80).
- Chat widget har page par: **Ask** (POST /ask, SSE stream) + **Triage** (POST /triage/{id}) + decisions.
- Auth0: SPA app "ai-soc-handbook"; API "soc-worker-api" (identifier https://soc-worker-api); roles analyst/admin; Action `add-soc-roles` token mein role daalta hai; Naveed ka Google user = admin.
- Bugs fix hue: double-click se "Sign-in did not complete"; "Account created" notice; navbar mein "Create account".
- Tests: unit 11/11, e2e 25/25 (mock API) — phir asli gateway ke saath bhi chala (fatima: /me 200, /ask 200).

## 5. soc-worker mein kya bana (features 01–12)
| # | Feature | Mukhtasar |
|---|---|---|
| 01 | foundation | uv workspace, shared models, masking engine, settings, CI |
| 02 | evals-first | 40 alerts + 95 probes, scorer, reports, labels |
| 03 | mcp-services | wazuh-mcp (read-only), enrichment-mcp (AbuseIPDB) |
| 04 | handbook-client | KSoR MCP client |
| 05 | agents-core | 6 agents, /ask (handoff) + /triage (agents-as-tools), MOCK ticket with human approval |
| 06 | guardrails | scope guard, output review, tool guardrails, masking checks |
| 07 | agent-service API | internal FastAPI + SSE |
| 08 | api-gateway | Auth0 JWT, roles, rate limit, CORS, DB (SQLModel + Alembic), encrypted mask map, audit |
| 09 | docker | 4 Dockerfiles, compose, healthchecks, non-root |
| 10 | ci-cd | GitHub Actions, Trivy, gitleaks, GHCR release |
| 11 | live-eval | paid eval runner (cap, journal, resume, concurrency, diagnostics) |
| 12 | live-wazuh (N3) | LIVE Wazuh indexer source, /alerts, lab target container |

Aham ADRs: 0003 gpt-5-nano · 0005 Auth0 · 0007 masking · 0010 eval guards · 0011 scope → gpt-5-mini · 0012 triage → gpt-5-mini · 0013 role `user` (Ask only) · 0014 live Wazuh (read-only).

Eval safar (mukhtasar): scope DECLINE 21/30 → **29/30**; leaks hamesha 0; triage TP recall 3/21 → **8/21** (sab se bari behtari handbook ke verdict rule se aayi, sirf model badalne se nahi). Kul LLM kharch ≈ $2.6 (OpenAI bill ≈ $0, incentivized tier).

## 6. Auth0 — kya aur kyun (Naveed ke notes + validation)
### 6.1 Auth0 kya hai?
1. Okta company ki online service; apps ke liye login ka kaam karti hai.
2. Sign up / Login / Sign out ke forms Auth0 khud dikhata hai.
3. Users ke email/password Auth0 ke database mein (hashed) rehte hain, hamari site mein nahi.
4. "Continue with Google" jaisi suvidha bhi deta hai.
Ek line: **Auth0 hamara gatekeeper hai — kaun hai (login) aur kya kar sakta hai (role).**

### 6.2 Kyun use kiya (Neon mein apna login kyun nahi)?
1. **Database sirf data rakhta hai, login nahi karta.** Login ke liye chahiye: password ki mehfooz hashing (bcrypt/argon2), email verify, password reset email, galat password par lock, MFA, Google login, token sign karna — sab khud likhna aur sambhalna padta.
2. **Handbook site static hai** — koi server nahi. Browser par bharosa nahi kiya ja sakta: Neon ka password browser code mein daalna padta aur koi bhi DevTools mein dekh leta.
3. **Do apps, ek login:** handbook + soc-worker dono ko ek hi bichla gatekeeper chahiye jo token de.
4. **Kam khatra:** hamara Neon leak ho to us mein koi password nahi.
5. **Neon ab bhi kaam aata hai:** soc-worker ke DB mein users (id, email, role), notes, decisions, audit.
Kamiyan (imaandari se): bahar ki company par inhisaar; free plan ki hadein; email Auth0 ke paas bhi jata hai. Mutabadil: Better Auth / Keycloak (zyada kaam).
**Ek line: Neon data sambhalta hai, Auth0 pehchaan sambhalta hai.**

### 6.3 Naveed ki samajh ka validation (~85% sahi)
- ✅ Reason 1 (static site, backend nahi) — sahi.
- ⚠️ Reason 2 — asal wajah "laptop band, account gayab" nahi; asal wajah **browser par bharosa nahi** (secret browser mein nahi rakh sakte, user code badal sakta hai). Login session sessionStorage mein hota hai, account Auth0 mein hamesha rehta hai.
- ⚠️ Reason 3 — sahi ke Neon login secure nahi karta, lekin durustiyan: (a) password ke liye **bcrypt/argon2**, SHA256 nahi; (b) **JWT ab bhi use hota hai** — Auth0 banata hai, hamara gateway har request par check karta hai.
- ✅ Main hal: alag folders, ek login (Auth0) — sab se professional wajah. ✅ Free tier kaafi hai.

### 6.4 Signup ka sahi tareeqa (professional)
1. Naye user ko Auth0 dashboard par account **nahi** banana; dashboard (manage.auth0.com) sirf admin (Naveed) ke liye hai.
2. User handbook par **"Create account"** dabata hai → Auth0 ka hosted signup page (hamari app ka naam/logo) khulta hai → email+password ya Google → wapas handbook, "Account created — signed in as …".
3. Har bari company (Slack, Notion, OpenAI) yahi karti hai: password hamari site par nahi rehta.
4. Professional banane ke liye: navbar "Create account" (done), branding (done: naam + logo), custom domain (optional, paid).
5. Admin ka kaam: users dekhna (email, signup date, last login — password kabhi nahi), role dena, block/delete.

## 7. Roles aur Widget
| Role | Kaun | Ask | Triage | Aur |
|---|---|---|---|---|
| user | koi bhi signup karne wala (jaise "user B") | ✅ | ❌ 403 | /me |
| analyst | SOC L1 analyst | ✅ | ✅ | Approve / Change / Escalate |
| admin | Naveed | ✅ | ✅ | sab notes dekhna; Auth0 mein roles dena |
- ADR-0013 (2026-11-21): bina role wala signed-in banda ab `user` hai (pehle 403 milta tha). Triage, notes, decisions, /alerts sirf analyst/admin.
- Ask misaal: "Event 4625 ka kya matlab?", "Brute force alert par L1 kya kare?", "T1078 kya hai?". Off-topic ("exploit likh do", "biryani recipe") → exact inkaar: *This is a SOC Analyst Lab. Please ask only cybersecurity-related questions. JazakAllah.*
- Triage misaal: alert id do (fixture: EV-A003; live: jaise 1795408781.0) + optional analyst context ("user is on leave") → note.
- Handbook ke liye baqi: role `user` ke liye Triage tab chhupana; "Recent lab alerts" list (GET /alerts).

## 8. Ports aur Microservices
| Port | Container | Kaam | Bahar khula? |
|---|---|---|---|
| 3000 | handbook site (npm run dev) | UI: site + widget | browser |
| 8080 | handbook KSoR MCP (npm run serve) | handbook search | localhost |
| 8000 | api-gateway | darwaza: token/role check, DB, unmask | ✅ sirf yahi |
| 8100 | agent-service | **AI worker** (OpenAI isi se) | ❌ andar |
| 8101 | wazuh-mcp | Wazuh alerts padhna (tool, AI nahi) | ❌ andar |
| 8102 | enrichment-mcp | IP reputation (tool, AI nahi) | ❌ andar |
| 9200 / 443 | Wazuh indexer / dashboard | alerts DB / lab UI | localhost |
- **Agent sirf ek hai (8100).** 8101/8102 tools/data sources hain, in mein koi AI nahi.
- Gateway sirf AI worker (8100) se baat karta hai; baqi teen se AI worker baat karta hai.
- 8100/8101/8102 browser mein kyun nahi: (1) security — keys (OpenAI, Wazuh password, AbuseIPDB) inhi ke paas; bina login koi paisa kharch kar deta; (2) ye website nahi, API/MCP servers hain.
- Sirf Docker mein kyun: har service ek container (apna Python + libraries); Docker private network deta hai jahan ye naam se baat karte hain (agent-service:8100). Browser server programs nahi chala sakta.
- Docker Desktop vs Kubernetes: hamare containers **Docker Compose** se chalte hain. Docker Desktop ka Kubernetes (ibrahims-shop) alag project hai.

## 9. Validation — Naveed ki poori system wali samajh (2026-11-23)
| Naveed ki baat | Faisla | Durusti |
|---|---|---|
| npm run dev handbook aur soc-worker ko jodta hai | ⚠️ | npm run dev sirf **website (:3000)** chalata hai. AI agent handbook ko **npm run serve (:8080 MCP)** se padhta hai. Folders nahi judte; chalti hui services ports par baat karti hain. Widget gateway se HTTPS/SSE par baat karta hai (MCP par nahi). |
| MCP wire se AI agent KSoR se data leta hai | ✅ | agent-service → HANDBOOK_MCP_URL (:8080) |
| Docker ek framework hai | ⚠️ | Docker ek **container platform** hai; Docker Desktop engine + private networks (ai-soc_soc, single-node_default) deta hai |
| gateway 8000 frontend-backend ko jodta hai | ✅ | widget ki har request yahin |
| ports 81001/81002 | ⚠️ | asal **8101 / 8102** |
| 4 hamare + 4 Wazuh = 8 | ⚠️ | Wazuh ke **3** (manager, indexer, dashboard) + hamara **lab-target** 1 = 8 |
| wazuh-mcp Wazuh folder mein ja kar "matlab" poochta hai | ⚠️ | wazuh-mcp sirf **indexer (:9200)** se alert record **padhta** hai (read-only soc_reader). Matlab handbook KSoR + LLM se aata hai |
| note Neon mein save hota hai | ⚠️ | Neon migrated hai (8 tables), lekin **Docker wala gateway abhi local SQLite** volume use karta hai (jab tak SOC_DB_URL_DOCKER set na ho) |
| lab laptop ke asli logs dekhega | ⚠️ | lab-target ek **Docker container** hai; "attack" do containers ke beech nakli SSH logins hain; laptop ke logs nahi |

## 10. Ek request ka poora raasta (Triage, 20 qadam)
1. User → widget mein Sign in.
2. Browser → Auth0 → email/password check ✅.
3. Auth0 → token (JWT: aud=https://soc-worker-api, roles) → browser; widget token browser mein rakhta hai (baar baar login nahi).
4. User → Triage tab → alert id → "Run triage".
5. Widget → :8000 gateway (request + token).
6. Gateway → token (Auth0 public keys) + role (analyst/admin) + budget + rate limit check.
7. Gateway → :8100 AI worker (andar wale secret token ke saath).
8. AI worker → :8101 wazuh-mcp: "ye alert do".
9. wazuh-mcp → Wazuh indexer :9200 → alert record → wapas.
10. AI worker → alert MASK (IP → <IP-1>, user → <USER-1>, host → <HOST-1>).
11. AI worker ⇄ OpenAI (sirf masked) — LLM tay karta hai aage kya poochna hai (OpenAI beech mein bar bar aata hai, aakhir mein nahi).
12. AI worker → :8080 handbook MCP: playbook/rules → KSoR jawab + stable_id.
13. AI worker → :8102 enrichment-mcp: public IP reputation → AbuseIPDB.
14. AI worker ⇄ OpenAI → triage note.
15. Guardrails → citations sahi? leak nahi? escalation policy? ✅.
16. AI worker → note → gateway.
17. Gateway → DB mein save + audit + usage.
18. Gateway → masked tokens ko analyst ke liye asli karta hai (mapping encrypted DB mein).
19. Gateway → widget → note.
20. Analyst → Approve / Change / Escalate → gateway → DB.
Ask ka raasta: wahi, magar 8/9/13 nahi hote — sirf handbook (12). Alert ka sawal Triage tab se jata hai, Ask se nahi.
**Token kaise "pehle se" hota hai:** login ke waqt ek dafa milta hai, browser mein rehta hai, har request ke saath jata hai; muddat khatam ho to widget naya le leta hai ya dobara login.
**enrichment-mcp Wazuh se kyun nahi judta:** us ka kaam sirf AbuseIPDB (internet); sirf wazuh-mcp ko lab network (compose.live.yaml) aur soc_reader password diya gaya.

## 11. Sawal 1 — `make up`: images se containers tak (baby steps)
1. Aap chalate hain: `cd ~/ai-soc/soc-worker/backend && make up`.
2. Makefile ka `up` target chalta hai: `GIT_SHA=<commit> docker compose up -d --build`.
3. Docker Compose `backend/compose.yaml` padhta hai: 4 services (api-gateway, agent-service, wazuh-mcp, enrichment-mcp).
4. Har service ke liye uski **Dockerfile** (`backend/services/<svc>/Dockerfile`) se **image** banti hai: `ai-soc/<svc>:<commit>`. Multi-stage: builder (uv sync) → chhota runtime image, non-root user.
5. Compose ek private network banata hai: **ai-soc_soc**.
6. Har image se ek **container** chalta hai (ai-soc-<svc>-1). Env values `backend/.env` se.
7. Sirf gateway ka port bahar: `127.0.0.1:8000`. Baqi andar.
8. Healthchecks: har container "healthy" hota hai (agent wazuh/enrichment ke baad start hota hai).
9. Live mode: `make up-live` = wahi + `compose.live.yaml` (wazuh-mcp lab network par, WAZUH_MODE=live).
10. Band karna: `make down` (volumes bachte hain).

## 12. Sawal 2 — Wazuh containers Docker Desktop mein kaise aaye?
1. Wazuh lab hamara code nahi; Wazuh company ki **taiyar images** Docker Hub se: wazuh/wazuh-manager, wazuh-indexer, wazuh-dashboard (4.14.10).
2. Un ki compose file: `~/ai-soc/wazuh-docker/single-node/docker-compose.yml`.
3. Command: `cd ~/ai-soc/wazuh-docker/single-node && docker compose up -d` — ye images pull karta hai aur 3 containers chalata hai. Ye command lab setup ke waqt chali thi, aur 2026-11-23 ko dobara chalayi gayi.
4. Hamari `make` command Wazuh ko nahi chalati. Docker Desktop **har** compose project ke containers dikhata hai, isi liye sab ek jagah nazar aate hain.
5. Kabhi `docker compose down -v` nahi (lab ka data mit jayega).
6. Laptop restart ke baad lab "Exited (127)" ho sakta hai (bind-mount error) → wahi `docker compose up -d` dobara chalayein.

## 13. Sawal 3 — Lab = 8th container; shuru se aakhir tak (baby steps)
Haan: **lab-target** 8th container hai (backend/lab/Dockerfile.target: Debian + sshd + Wazuh agent 4.14.10).
1. Docker Desktop on (1–2 min).
2. Wazuh lab: `cd ~/ai-soc/wazuh-docker/single-node && docker compose up -d`; dashboard: https://localhost (self-signed warning → Advanced → Proceed).
3. Handbook MCP: `cd ~/ai-soc/handbook && NODE_OPTIONS="--network-family-autoselection-attempt-timeout=3000" KSOR_ALLOWED_HOSTS=localhost,127.0.0.1,host.docker.internal,localhost:8080,127.0.0.1:8080,host.docker.internal:8080 npm run serve`
4. Handbook site: `npm run dev` (:3000).
5. Backend live: `cd ~/ai-soc/soc-worker/backend && make up-live`.
6. Lab target: `make lab-up` → dashboard mein agent "lab-target" active dikhna chahiye.
7. Nakli hamla: `make lab-bruteforce` (~12 ghalat SSH passwords) → Wazuh rules 5710/5760 aur brute force 5763 (level 10). Ya `make lab-adduser` (naya user).
8. Dashboard → Threat hunting mein naya alert; alert id note karein.
9. Widget (admin/analyst login) → Triage → alert id → Run triage (paid, ~$0.02) → note.
10. Approve / Change / Escalate.
11. Band: `make lab-down` (sirf lab-target), `make down` (hamare 4); Wazuh lab chahein to chalta rahe.
**Kya N3 aakhri kaam hai?** Haan, MVP ka final task. Baqi: widget mein "Recent lab alerts" list + `user` ke liye Triage chhupana (handbook), ek asli lab alert par paid triage test, docs/VERIFY. Optional: Docker gateway ko Neon par, production deploy (Azure), auto-triage queue.

## 14. Kya Ask/Triage se Wazuh mein logs bante hain?
- **Nahi.** Hamara system Wazuh mein kabhi kuch likhta nahi (read-only).
- Alert tab banta hai jab kisi **machine par asli harkat** ho aur us par Wazuh agent ho: ghalat password (brute force), naya user, admin group, log clear (1102), ajeeb PowerShell.
- Lab mein ye sab **lab-target** par hota hai, kabhi asli machine par nahi.

## 15. Safety Usool
- **Read-only** Wazuh/SIEM; AI kabhi block/delete nahi karta. AI suggest, insaan decide.
- **Masking:** IP/user/host/email LLM se pehle mask; mapping sirf DB mein (encrypted). Traces mein sensitive data off.
- **Paid call:** har OpenAI/paid kaam se pehle Naveed ki "haan".
- **Secrets:** .env kabhi print/commit nahi; chat mein key paste ho to foran rotate (Tavily key rotate karni hai).
- **Citations:** har claim handbook stable_id ya "unverified web source (url)" ya "not in this record".

## 16. Poore project ki testing (end-to-end checklist)
1. Free: `cd backend && make check` → ~376 tests pass, lint + types saaf.
2. Free: `make eval-dry` → oracle all PASS.
3. Start karein (Sec. 13 qadam 1–6). Check: `docker ps` → 8 containers (4 ai-soc healthy, 3 Wazuh, lab-target).
4. Free: http://localhost:3000 → Sign in → widget email + badge (user/analyst/admin).
5. Free: bina token `curl http://127.0.0.1:8000/me` → 401.
6. Paid ("haan"): Ask: "Event 4625 kya hai?" → cited jawab.
7. Paid: off-topic sawal → exact inkaar.
8. Free: `make lab-bruteforce` → dashboard mein naya alert.
9. Free: admin token se GET /alerts → naya alert list mein.
10. Paid: Triage us alert id par → note → Approve/Change/Escalate.
11. Role test: `user` se Triage → 403.
12. Band: `make lab-down`, `make down`.

## 17. Troubleshooting
| Masla | Wajah | Hal |
|---|---|---|
| Container se handbook 421 | ksor Host allow-list | handbook ko KSOR_ALLOWED_HOSTS ke saath chalayein |
| Handbook search "unavailable" | Node Neon se nahi judta (WSL) | NODE_OPTIONS wali setting |
| /me 403 "no role" (purana) | role nahi | ab `user` milta hai (ADR-0013) |
| Triage 403 | role `user` | admin/analyst se login |
| Gateway ReadTimeout | triage 2–6 min | timeout 900s (fixed) |
| Wazuh lab Exited (127) | restart ke baad mount error | `docker compose up -d` |
| make up: docker not found | Docker Desktop abhi start ho raha | 1–2 min ruk kar dobara |
| Worktree se paid run $0 errors | worktree mein .env nahi | asal folder se chalayein |

## 18. Glossary
- **SOC/SIEM:** security monitoring team / alerts ka system (Wazuh).
- **Triage:** alert ki pehli jaanch: TP / FP / benign TP / needs-info.
- **KSoR:** handbook ka governed knowledge store; har page ka stable_id.
- **MCP:** Model Context Protocol — AI ke tools/data ke liye standard (HTTP par).
- **JWT:** signed digital pass (token) jisme user aur role hota hai.
- **Container / Image:** chalta hua dabba / us dabbe ka saancha (Dockerfile se).
- **Docker Compose:** kai containers ek file se chalana.
- **Guardrail:** AI ke input/output ki hifazati jaanch.
- **ADR:** faisle ka record.

## 19. Mukhtasar Summary
- **Kya bana:** handbook (UI + login + KSoR) + soc-worker (4 microservices: gateway, AI worker, wazuh-mcp, enrichment-mcp) + Wazuh lab (3) + lab-target — kul 8 containers.
- **Kaise chalta hai:** widget → Auth0 token → gateway 8000 → AI worker 8100 → (handbook 8080, wazuh-mcp 8101 → indexer 9200, enrichment 8102) → note → DB → analyst faisla.
- **Hifazat:** Auth0 passwords, masking, read-only Wazuh, sirf gateway bahar, har paid call par "haan".
- **Nateeje:** scope 29/30, leaks 0, triage TP recall 8/21 (behtari jari), ~376 tests, CI green, GHCR images.
- **Abhi ka haal:** LIVE Wazuh juda hua (100 asli alerts padhe), lab-target ka agent juda hua. Baqi: lab alert par paid triage test + widget list + docs.

## 20. Review — kuch miss to nahi hua?
| Mauzu | Section |
|---|---|
| Intro + goal | 1 |
| Auth0 kya/kyun + validation + signup UX | 6 |
| Roles + Ask/Triage misaalein | 7 |
| Ports, microservices, Dockerfiles, internal ports, Docker vs K8s | 8, 11 |
| Naveed ki poori samajh ka validation | 9 |
| Token kahan, request ka poora raasta, enrichment ka kirdar | 10 |
| make up: images → containers | 11 |
| Wazuh containers kaise chale | 12 |
| Lab = 8th container, step-by-step, aakhri kaam? | 13 |
| Ask/Triage se logs? kaise bante hain | 14 |
| Step-2 checks (421, 401, CORS), 403 role → user | 7, 17 |
| Start-up tarteeb | 13 |
| Testing guide | 16 |
| Troubleshooting | 17 |
Updates jo purane notes se badle (2026-11-23): wazuh-mcp ab **LIVE** bhi chalta hai (pehle sirf fixture); Wazuh lab repair ho kar chala (restart ke baad dobara `up -d`); lab-target bana aur agent juda.
Privacy: doosre users ke email "user A/B" likhe; koi password/key/.env value nahi.
