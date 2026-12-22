"""Future AGI tracing for the agent service (Future AGI Hacks bonus: "trace every step").

Opt-in and safe by default:
- Does nothing unless FI_API_KEY and FI_SECRET_KEY are set AND the Future AGI packages
  are installed (`uv pip install -r ../futureagi/requirements.txt`). The normal
  `uv sync --locked` build and CI do not change.
- Uses `exclusive_processor=False`, so the OpenAI Agents SDK keeps its own tracing too;
  Future AGI gets every agent run, LLM call, tool call, handoff and guardrail as spans.
- The agents only ever see MASKED alerts (masking happens before any LLM call), so the
  spans hold masked data only. Keys come from the environment, never from code.
"""

from __future__ import annotations

import logging
import os

log = logging.getLogger(__name__)

PROJECT_NAME = os.environ.get("FI_PROJECT_NAME", "ai-soc-triage-copilot")


def setup_futureagi_tracing() -> bool:
    """Start Future AGI tracing if configured. Returns True when tracing is on."""
    if not (os.environ.get("FI_API_KEY") and os.environ.get("FI_SECRET_KEY")):
        log.info("Future AGI tracing off (FI_API_KEY / FI_SECRET_KEY not set)")
        return False
    try:
        from fi_instrumentation import register
        from fi_instrumentation.fi_types import ProjectType
        from traceai_openai_agents import OpenAIAgentsInstrumentor
    except ImportError:
        log.warning("Future AGI keys are set but packages are missing: "
                    "uv pip install -r ../futureagi/requirements.txt")
        return False

    try:
        provider = register(
            project_name=PROJECT_NAME,
            project_type=ProjectType.OBSERVE,
            verbose=False,
        )
        OpenAIAgentsInstrumentor().instrument(tracer_provider=provider, exclusive_processor=False)
    except Exception:  # tracing must never stop the triage service
        log.exception("Future AGI tracing could not start; continuing without it")
        return False
    log.info("Future AGI tracing on, project %s", PROJECT_NAME)
    return True
