"""Print the newest Wazuh alerts the way our app sees them (feature 12). FREE: no LLM, no paid call.

Runs INSIDE the agent-service container (it holds AGENT_INTERNAL_TOKEN; the token is never printed):
    docker exec -i -e MINUTES=15 ai-soc-agent-service-1 python - < lab/show_alerts.py
Path: agent-service /v1/alerts -> wazuh-mcp get_new_alerts -> Wazuh indexer (read-only soc_reader).
"""

import json
import os
import urllib.request
from collections import Counter
from datetime import UTC, datetime, timedelta

minutes = int(os.environ.get("MINUTES", "15"))
since = (datetime.now(UTC) - timedelta(minutes=minutes)).strftime("%Y-%m-%dT%H:%M:%SZ")
url = f"http://localhost:8100/v1/alerts?since={since}&min_level=3&limit=100"
req = urllib.request.Request(url, headers={"X-Internal-Token": os.environ["AGENT_INTERNAL_TOKEN"]})
with urllib.request.urlopen(req, timeout=30) as resp:  # noqa: S310 (fixed http://localhost URL)
    data = json.load(resp)
if isinstance(data, list):
    items = data
else:
    items = next((v for v in data.values() if isinstance(v, list)), [])

print(f"Alerts in the last {minutes} min (since {since}): {len(items)}")
for (rule, level, desc, agent), n in Counter(
    (a["rule_id"], a["rule_level"], a["rule_description"], a["agent_name"]) for a in items
).most_common():
    print(f"  {n:>3} x rule {rule:<5} level {level:<2} {agent:<14} {desc}")
top = max(items, key=lambda a: a["rule_level"], default=None)
if top:
    print(f"Highest-level alert id (use it for Triage): {top['id']}")
    print(f"  rule {top['rule_id']}, level {top['rule_level']}: {top['rule_description']}")
