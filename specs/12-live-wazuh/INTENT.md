# INTENT — 12 live-wazuh (N3, the final task)
Owner: Naveed (10%). Condensed from his session-5 instructions (2026-11-21/23); see progress.md "Session 5".

- Our AI SOC worker must triage **REAL alerts from my local Wazuh lab**, not only the 40 recorded ones.
- Choices I made: repairing the lab is allowed (never `down -v`); use a **dedicated read-only user**; build a
  **lab target container** that creates real alerts on demand.
- Read-only always: the app never writes to Wazuh. Masking before any LLM call. Paid Triage only after my "haan".
- Done when: I attack the lab target, see the alert in the Wazuh dashboard and in `/alerts`, and Triage it.
