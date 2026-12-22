# Future AGI Hacks submission: AI SOC Triage Copilot

**Track:** 02, Engineering at enterprise scale (an on-call agent that reads alerts and suggests the first step)
**Built with:** OpenAI Agents SDK, MCP, FastAPI, Python 3.12, uv, Docker, Wazuh, **Future AGI traceAI + ai-evaluation**

## The problem

A security operations (SOC) analyst gets hundreds of Wazuh alerts a day. Each one means
reading raw logs, looking up what the rule means, checking the IP and deciding whether
to escalate. Most alerts are noise, the real ones get buried, and a tired analyst at 3 AM
is the last line of defence. An AI that "helps" by inventing facts is worse than no AI:
a made-up IP or a made-up playbook step sends the analyst the wrong way.

**Who it is for:** SOC analysts and on-call security engineers at small and mid-size teams
that run Wazuh and have no 24/7 senior analyst.

## What the agent does

For one alert it writes a **cited triage note**: summary, evidence (each fact with its
source), labelled inferences, MITRE ids, a suggested verdict (TP / FP / needs_info),
severity, whether to escalate, and what information is missing.

- **Triage Agent** stays in control and uses tools: the SOC handbook (KSOR, a governed
  knowledge base served over MCP), IP reputation (public IPs only), the Wazuh alert (read-only MCP),
  and a research agent for trusted cyber sources.
- **Scope Guard** (input guardrail) declines anything off-topic before any tool or cost.
- **Note Reviewer** (output guardrail) blocks a note that breaks the rules.
- **Masking before every LLM call:** users, hosts and IPs become `<USER-1>`, `<HOST-2>`, `<IP-3>`.
- **A human always makes the final decision.** The escalation ticket tool needs human approval.

Architecture: [`backend/docs/architecture.md`](backend/docs/architecture.md).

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
  40-alert eval set (oracle, faulty and real-model recordings). GitHub workflow
  `Future AGI evals` runs it on every change and publishes the reports.
- Details and commands: [`futureagi/README.md`](futureagi/README.md).

## Results

| Recording | Notes passed | faithfulness | hallucination_score | claim_support |
|---|---|---|---|---|
| Sample (2 good, 2 bad) | 2/4: both bad notes caught | 0.667 | 0.623 | 0.469 |

Full reports from the 40-alert eval set: see the latest run of the `Future AGI evals`
workflow (artifact `future-agi-eval-reports`) and `futureagi/reports/`.

## Setup another team can follow

```bash
git clone <this repo> && cd ai-soc-worker/backend
make dev                                          # uv sync --all-packages
uv pip install -r ../futureagi/requirements.txt   # Future AGI packages
cp .env.example .env                              # add OPENAI_API_KEY, FI_API_KEY, FI_SECRET_KEY
make check                                        # lint + types + tests
python ../futureagi/eval_triage_notes.py --recording ../futureagi/sample/recording.jsonl \
  --alerts ../futureagi/sample/alerts --ksor-ids ../futureagi/sample/ksor_stable_ids.txt \
  --mitre-ids ../futureagi/sample/ksor_mitre_ids.txt
```

All alert data is simulated or public (home lab). No real customer data.
