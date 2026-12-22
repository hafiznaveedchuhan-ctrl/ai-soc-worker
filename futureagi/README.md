# Future AGI: tracing and evals for the SOC triage copilot

Built for **Future AGI Hacks** (track 02, engineering at enterprise scale). Two parts:

| Part | What it does | File |
|---|---|---|
| Tracing | Every agent run, LLM call, tool call, handoff and guardrail of the agent service becomes a span in Future AGI (traceAI for the OpenAI Agents SDK). | `backend/services/agent-service/src/agent_service/observability.py` |
| Evals | Scores recorded triage notes: Future AGI `faithfulness`, `hallucination_score`, `claim_support` (+ hosted `detect_hallucination` judge), plus four guard checks from the project rules. | `futureagi/eval_triage_notes.py` |

## Setup

```bash
cd backend
uv sync                                        # normal project setup
uv pip install -r ../futureagi/requirements.txt   # Future AGI packages (kept out of uv.lock)
```

Get keys at https://app.futureagi.com (Keys page) and put them in `backend/.env` (never in the repo):

```
FI_API_KEY=...
FI_SECRET_KEY=...
```

## Run the evals (no OpenAI call, no Future AGI key needed for the local evals)

```bash
python futureagi/eval_triage_notes.py \
  --recording backend/evals/recordings/paid/2026-11-18-0507-12a8cf9-alerts.jsonl \
  --alerts backend/evals/data/alerts \
  --ksor-ids backend/evals/data/reference/ksor_stable_ids.txt \
  --mitre-ids backend/evals/data/reference/ksor_mitre_ids.txt
# add --hosted to also run Future AGI's hosted judge (needs the FI keys)
```

Quick demo on the 4-note sample (2 good, 1 hallucinated, 1 rule-breaking):

```bash
python futureagi/eval_triage_notes.py --recording futureagi/sample/recording.jsonl \
  --alerts futureagi/sample/alerts --ksor-ids futureagi/sample/ksor_stable_ids.txt \
  --mitre-ids futureagi/sample/ksor_mitre_ids.txt
python -m pytest -q futureagi/tests
```

The report lands in `futureagi/reports/` as Markdown and JSON. The GitHub workflow
`Future AGI evals` runs all of this on every change and uploads the reports.

## Turn on tracing

With the keys set and the packages installed, start the agent service as usual
(`make dev` or `python -m agent_service`). `setup_futureagi_tracing()` runs first and
sends spans to the Future AGI project `ai-soc-triage-copilot` (Observe). Without keys it
does nothing. The agents only see masked alerts, so traces hold masked data only.

## How the eval decides

A note passes only if **all** of these pass:

1. Future AGI `faithfulness`, `hallucination_score`, `claim_support`: the summary and every
   evidence fact that claims to come from the alert must be supported by the raw alert.
   Both sides are masked the same way first (IP, USER, HOST), because the agent only ever
   sees masked data.
2. `human_final_decision`: `final_decision_by` must be `human`.
3. `evidence_has_source`: no evidence fact without a source.
4. `citations_exist_in_handbook`: every citation is a real KSOR handbook id.
5. `mitre_ids_known`: every MITRE id is one the handbook covers or the Wazuh rule itself carries.
