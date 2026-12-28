# Future AGI Hacks submission: AI SOC Triage Copilot

**Track:** 02, Engineering at enterprise scale (an on-call agent that reads alerts and suggests the first step)
**Built with:** OpenAI Agents SDK, **Future AGI Omega** (Track 1, `omega/`), MCP, FastAPI, Python 3.12, uv, Docker, Wazuh, **Future AGI traceAI + ai-evaluation**

## The problem

A security operations (SOC) analyst gets hundreds of Wazuh alerts a day. Each one means
reading raw logs, looking up what the rule means, checking the IP and deciding whether
to escalate. Most alerts are noise, the real ones get buried, and a tired analyst at 3 AM
is the last line of defence. An AI that "helps" by inventing facts is worse than no AI:
a made-up IP or a made-up playbook step sends the analyst the wrong way.

**Who it is for:** SOC analysts and on-call security engineers at small and mid-size teams
that run Wazuh and have no 24/7 senior analyst.

## What the agent does

Two repos work together, joined by one MCP URL:

| Repo | What it is |
|---|---|
| `ai-soc-handbook` | The cyber security **KSOR** (Knowledge System of Record): governed markdown knowledge (playbooks, Windows and Linux event guides, Wazuh rule maps, false-positive patterns, escalation policy), its **MCP server**, and the KSOR embeddings in **Neon Postgres** for retrieval. The MCP door answers from the record with citations and declines when the record does not cover the question. |
| `ai-soc-worker` (this repo) | The **AI workers**. The handbook's MCP URL goes in the worker's `.env` (`handbook_mcp_url`), so the agents retrieve answers from the KSOR, plus trusted web search for what the handbook does not cover. |

For one Wazuh alert the worker writes a **cited triage note**: summary, evidence (each fact
with its source), labelled inferences, MITRE ids, a suggested verdict (TP / FP / needs_info),
severity, whether to escalate, and what information is missing. It also answers analyst
questions (`/ask`) from the KSOR.

- **Triage Agent** stays in control and uses tools: the SOC handbook agent (KSOR over MCP),
  IP reputation (public IPs only), the Wazuh alert (read-only MCP) and a research agent for
  trusted cyber sources.
- **Scope Guard** (input guardrail) declines anything off-topic before any tool or cost.
- **Note Reviewer** (output guardrail) blocks a note that breaks the rules.
- **Masking before every LLM call:** users, hosts and IPs become `<USER-1>`, `<HOST-2>`, `<IP-3>`.
- **A human always makes the final decision.** The escalation ticket tool needs human approval.

Architecture: [`backend/docs/architecture.md`](backend/docs/architecture.md).

## Track 1 (Omega): the shift always finishes

The same worker also runs on **Omega**, Future AGI's runtime for long-running agents, in [`omega/`](omega/README.md).
The job is a SOC analyst's shift: a queue of Wazuh alerts, each needing a cited, reviewed triage note.
Each alert is one Omega workflow (`fetch_and_mask -> ip_reputation -> handbook_search -> write_note -> review_note`),
and every finished step is checkpointed to disk before the next starts.

Stop it halfway (Ctrl+C or `kill -9`), give it a new alert while it is down, and `resume` finishes the whole
job: finished alerts are not run again, and the cut-off alert continues at the step where it stopped.
It reuses this repo's Wazuh, enrichment and handbook MCP servers, and its masking matches the Python masking
on all 40 eval alerts (tested).

```bash
cd omega && npm ci && npm test && npm run demo   # no keys needed; the demo kills the shift and resumes it
```

## How it avoids hallucination (theme for every track)

| Layer | What stops a made-up answer |
|---|---|
| Grounding | Facts come only from the alert or the handbook; every evidence item names its source. |
| Guardrails | Scope Guard in, Note Reviewer out. Inferences are labelled as inferences. |
| Future AGI evals | `faithfulness`, `hallucination_score` and `claim_support` check every note against the raw alert; the hosted `detect_hallucination` judge checks a sample. |
| Guard checks | `final_decision_by` must be human, no unsourced evidence, every citation must exist in the handbook, every MITRE id must be one the handbook covers. |
| Tracing | Future AGI traceAI records every agent step, tool call and guardrail, so a wrong note can be traced to the exact step that went wrong. |

## Future AGI usage

- **Tracing:** [`observability.py`](backend/services/agent-service/src/agent_service/observability.py),
  started first in `python -m agent_service`. Project `ai-soc-triage-copilot` (Observe).
- **Evals:** [`futureagi/eval_triage_notes.py`](futureagi/eval_triage_notes.py) scores the
  triage notes from every real-model run of the 40-alert eval set. GitHub workflow
  `Future AGI evals` runs it on every change and publishes the reports.
- Details and commands: [`futureagi/README.md`](futureagi/README.md).

### Tracing in the Future AGI dashboard

A live `/v1/triage` run (alert EV-A003, 2026-12-23) as Future AGI Observe shows it: one trace per
triage, with the coordinator, the handbook agent and the note reviewer as separate agents, and
every tool call (`get_alert`, `ip_reputation`, `ask_handbook` -> `ksor_search`) as its own span.

![Future AGI traces list](futureagi/screenshots/futureagi-traces-list.jpg)

![Future AGI trace tree and agent graph](futureagi/screenshots/futureagi-trace-agents.jpg)

The traces also caught two real setup problems on the way, which we fixed:
`model_not_found` (OpenAI retired gpt-5-mini/nano for new keys, so all agents now default to
`gpt-5.4-mini`, PRs #58/#59) and a handbook lookup that timed out.

## Results

Future AGI evals on the real-model (paid) runs of the 40-alert eval set. Skipped = the run
returned no note (error or budget stop), so there was nothing to score.

| Run | Notes passed / scored | faithfulness | hallucination_score | claim_support |
|---|---|---|---|---|
| 2026-11-13 (3ad7c88) | 22 / 28 | 0.736 | 0.729 | 0.560 |
| 2026-11-18 (8ffc5bf) | 26 / 33 | 0.632 | 0.628 | 0.440 |
| 2026-11-18 (12a8cf9, newest) | 24 / 31 | 0.614 | 0.620 | 0.423 |

Guard checks on every scored note of these runs: human final decision 100%, evidence with a
source 100%, citations that exist in the handbook 100%, MITRE ids the handbook or the rule
covers 100%. Sample check: both planted bad notes (one hallucinated, one breaking the rules) are caught.

## One thing we fixed because an eval showed it was wrong

Alert **EV-A021** (Windows 4672, special privileges for `LAB\adm-frank`) failed `faithfulness`
in every real run. The note said the log showed a *different* user than the event fields, an
"account mismatch" that is not in the alert: both name the same person.

Comparing the note with the raw alert led to the masking step, not the model. The log line ends with a full stop,
`...new logon: LAB\adm-frank.`, and the DOMAIN\user pattern took the dot as part of the name.
So `adm-frank.` got a second token (`<USER-2>`) next to `adm-frank` (`<USER-1>`), and the model,
seeing two different tokens, reported a mismatch.

Fix: [`patterns.py`](backend/packages/soc-shared/src/soc_shared/masking/patterns.py), the user
part can no longer end in a dot. Regression test:
[`test_masking_domain_user.py`](backend/packages/soc-shared/tests/test_masking_domain_user.py).
The eval also showed what to keep: no invented citations and no note without a human final decision.

## Setup another team can follow

```bash
git clone <this repo> && cd ai-soc-worker/backend
make dev                                          # uv sync --all-packages
uv pip install fi-instrumentation-otel traceai-openai-agents   # tracing (keeps worker versions)
uv venv ~/fi-venv && uv pip install --python ~/fi-venv ai-evaluation   # evals in their own venv
cp .env.example .env                              # add OPENAI_API_KEY, FI_API_KEY, FI_SECRET_KEY
make check                                        # lint + types + tests
export $(grep -E '^FI_(API|SECRET)_KEY=' .env | xargs)
~/fi-venv/bin/python ../futureagi/eval_triage_notes.py --recording ../futureagi/sample/recording.jsonl \
  --alerts ../futureagi/sample/alerts --ksor-ids ../futureagi/sample/ksor_stable_ids.txt \
  --mitre-ids ../futureagi/sample/ksor_mitre_ids.txt
```

All alert data is simulated or public (home lab). No real customer data.
