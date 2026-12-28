# AI SOC Worker on Omega: a shift that always finishes

**Future AGI Hacks, Track 1 (Best agent for a real job, Omega).**

The real, boring job: a SOC analyst's shift. A queue of Wazuh alerts comes in, and every one of them needs a
cited triage note before a human decides. The worker runs the whole queue on Omega. Stop it at any moment,
with Ctrl+C, `kill -9`, a crash or a closed laptop, hand it new alerts while it is down, and it still finishes
the job: alerts already done are not run again, and the alert that was cut off resumes at the step where it
stopped.

This folder is the Omega version of the Python worker in [`../backend`](../backend). It reuses that
worker's parts, not a copy of them: the same Wazuh MCP server, enrichment MCP server and handbook (KSOR) MCP
server, the same 40 eval alerts, and masking that gives exactly the Python output (a test checks all 40).

## The workflow (one Omega workflow per alert)

```
input -> fetch_and_mask -> ip_reputation -> handbook_search -> write_note (agent) -> review_note -> final
```

| Step | What it does |
|---|---|
| `fetch_and_mask` | Reads the alert from `wazuh-mcp` (read-only) and masks users, hosts, IPs and emails to `<USER-1>`, `<HOST-2>`, `<IP-3>` before anything else sees it. Only masked data enters the workflow state, the checkpoints and the model. |
| `ip_reputation` | Public IPs only, through `enrichment-mcp`. The tool unmasks the token itself; the model never sees a real IP. |
| `handbook_search` | Searches the governed SOC handbook (KSOR) for the rule and its MITRE techniques. |
| `write_note` | The only model call. The writer agent has **no tools**, so it can never fetch, look up or act on anything itself. |
| `review_note` | Deterministic guard checks: every citation must be a handbook hit, every MITRE id must be in the alert or a hit, no verdict or escalation without a citation, no raw IP or email, no claim that the AI took an action, and `final_decision_by` is always `human`. A blocked note is kept with its problems, so the analyst sees why. |

Omega's `AgentWorkflowRunner` checkpoints every step, and the worker writes each checkpoint to disk
(atomically) before the next step starts. The shift queue (`shift.json`) records which alerts are done.
On `resume`, finished alerts are skipped and an unfinished alert continues with `runner.resume()` from its
saved checkpoint.

## Run it (no keys needed)

Node.js 22.18 or newer.

```bash
cd omega
npm ci
npm test          # 8 tests: masking parity, reviewer, live model path, stop and resume
npm run demo      # the Track 1 test, end to end (below)
```

For real handbook citations offline, clone the handbook next to this repo and point at it:

```bash
git clone https://github.com/hafiznaveedchuhan-ctrl/ai-soc-handbook ../../ai-soc-handbook
HANDBOOK_DIR=../../ai-soc-handbook npm run demo
```

`npm run demo` does exactly what the judges will do:

1. Starts a shift of 5 alerts.
2. Kills the process with `SIGKILL` in the middle of the 3rd alert's `handbook_search` step.
3. Hands the stopped worker a **new** alert (`examples/new-alert-LIVE-0001.json`).
4. Resumes, and checks: all 6 alerts finished, the 2 finished alerts were not run again, the cut-off alert
   resumed at `handbook_search` (no second fetch), every alert has a reviewed note.

## Use it by hand

```bash
node src/cli.mjs start EV-A001 EV-A002 EV-A007 EV-A013 EV-A033 --offline   # Ctrl+C at any point
node src/cli.mjs add --file examples/new-alert-LIVE-0001.json             # a new task while it is down
node src/cli.mjs resume --offline                                         # finishes the whole job
node src/cli.mjs status
```

`--since 2026-11-11T00:00:00Z --min-level 7` queues alerts from Wazuh instead of a list of ids.
Results: `.shift-state/SHIFT_REPORT.md`, and per alert `alerts/<id>/note.masked.json`. The analyst's
unmasked copy, `note.for-analyst.json`, stays on this machine only (`.shift-state` is git-ignored).

## Live mode (real model, real MCP servers)

Drop `--offline` and set what you have. Anything not set falls back to the offline source.

| Variable | Live source |
|---|---|
| `OPENAI_API_KEY` | the note writer, `OMEGA_MODEL` (default `openai:gpt-5.4-mini`, the Python worker's model) |
| `WAZUH_MCP_URL` | `http://127.0.0.1:8101/mcp` (`make serve-wazuh-mcp` in `backend`) |
| `ENRICHMENT_MCP_URL` | `http://127.0.0.1:8102/mcp` (`make serve-enrichment-mcp`, needs `ABUSEIPDB_API_KEY`) |
| `HANDBOOK_MCP_URL` | the ai-soc-handbook KSOR MCP server |

```bash
export OPENAI_API_KEY=... WAZUH_MCP_URL=http://127.0.0.1:8101/mcp ENRICHMENT_MCP_URL=http://127.0.0.1:8102/mcp
node src/cli.mjs start EV-A001 EV-A002 EV-A007 EV-A013 EV-A033
npm run demo -- --live
```

## Offline mode, honestly

`--offline` swaps only the model: a scripted writer restates what the masked alert and the handbook hits
say and always suggests `needs_info`. It makes no security judgement. It exists so the stop-and-resume
behaviour can be checked from a clean clone with no keys and no cost.

## Limits

- A step that was running when the process died runs again on resume (the Omega tool journal is not set up).
  Every tool here is read-only and idempotent (reading an alert, a cached IP lookup, a handbook search), so
  a repeat changes nothing. The finished steps before it are never repeated.
- Alerts are worked one at a time, in queue order.
