// Where the worker reads from. Each source has a live mode (the repo's own MCP servers) and an offline
// mode (files in this repo), so the shift runs from a clean clone with no keys at all.
//
//   alerts    WAZUH_MCP_URL       -> wazuh-mcp get_alert / get_new_alerts (read-only)
//             else ALERTS_DIR     -> backend/evals/data/alerts/*.json (the same fixtures wazuh-mcp serves)
//   ip rep    ENRICHMENT_MCP_URL  -> enrichment-mcp ip_reputation (public IPs only)
//             else                -> classified locally, never sent anywhere ("not_queried")
//   handbook  HANDBOOK_MCP_URL    -> ai-soc-handbook KSOR MCP `search`
//             else HANDBOOK_DIR   -> keyword search over a local clone of ai-soc-handbook/knowledge
//             else                -> "unavailable" (the note must then say needs_info, never guess)
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { McpHttpClient } from "@future-agi/omega-core";
import { classifyIp } from "./masking.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
export const DEFAULT_ALERTS_DIR = resolve(HERE, "../../backend/evals/data/alerts");
const ALERT_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

function structured(result, tool) {
  if (result?.isError) {
    const text = (result.content ?? []).map((c) => c.text ?? "").join(" ").slice(0, 300);
    throw new Error(`${tool} failed: ${text || "error"}`);
  }
  if (result?.structuredContent) return result.structuredContent;
  const text = (result?.content ?? []).map((c) => c.text ?? "").join("");
  return JSON.parse(text);
}

// ---- alerts -----------------------------------------------------------------------------------------
export function alertSource(env = process.env) {
  if (env.WAZUH_MCP_URL) {
    const client = new McpHttpClient({ url: env.WAZUH_MCP_URL, requestTimeoutMs: 20_000, cacheToolsList: true });
    return {
      kind: `wazuh-mcp (${env.WAZUH_MCP_URL})`,
      async get(alertId) {
        return structured(await client.callTool("get_alert", { alert_id: alertId }), "get_alert");
      },
      async since(since, minLevel = 3, limit = 20) {
        const out = structured(await client.callTool("get_new_alerts", { since, min_level: minLevel, limit }), "get_new_alerts");
        return out.alerts.map((a) => a.id);
      }
    };
  }
  const dir = resolve(env.ALERTS_DIR ?? DEFAULT_ALERTS_DIR);
  return {
    kind: `fixture files (${dir})`,
    async get(alertId) {
      if (!ALERT_ID_RE.test(alertId)) throw new Error(`invalid alert id: ${alertId}`);
      const file = join(dir, `${alertId}.json`);
      if (!existsSync(file)) throw new Error(`alert not found: ${alertId}`);
      return JSON.parse(readFileSync(file, "utf8"));
    },
    async since(since, minLevel = 3, limit = 20) {
      const t = Date.parse(since);
      return readdirSync(dir)
        .filter((f) => f.endsWith(".json"))
        .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")))
        .filter((a) => Date.parse(a.timestamp) >= t && (a.rule?.level ?? 0) >= minLevel)
        .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp))
        .slice(-limit)
        .map((a) => a.id);
    }
  };
}

// ---- IP reputation ------------------------------------------------------------------------------------
export function reputationSource(env = process.env) {
  if (env.ENRICHMENT_MCP_URL) {
    const client = new McpHttpClient({ url: env.ENRICHMENT_MCP_URL, requestTimeoutMs: 20_000, cacheToolsList: true });
    return {
      kind: `enrichment-mcp (${env.ENRICHMENT_MCP_URL})`,
      async check(ip) {
        return structured(await client.callTool("ip_reputation", { ip }), "ip_reputation");
      }
    };
  }
  return {
    kind: "offline (no lookup; nothing leaves the machine)",
    async check(ip) {
      const ipClass = classifyIp(ip);
      const isPublic = ipClass === "public";
      return {
        ip_class: ipClass,
        is_public: isPublic,
        status: "not_queried",
        reason: isPublic ? "offline mode: ENRICHMENT_MCP_URL not set" : `only public IPs are checked; this one is ${ipClass}`
      };
    }
  };
}

// ---- handbook (KSOR) ---------------------------------------------------------------------------------
export function handbookSource(env = process.env) {
  if (env.HANDBOOK_MCP_URL) {
    const client = new McpHttpClient({ url: env.HANDBOOK_MCP_URL, requestTimeoutMs: 30_000, cacheToolsList: true });
    return {
      kind: `ai-soc-handbook KSOR MCP (${env.HANDBOOK_MCP_URL})`,
      async search(query, k = 5) {
        let resp;
        try {
          resp = structured(await client.callTool("search", { query: query.slice(0, 2000), k }), "search");
        } catch (error) {
          return { status: "unavailable", reason: String(error.message ?? error).slice(0, 200), hits: [] };
        }
        if (resp.reason === "unavailable" || resp.reason === "unpublished") return { status: resp.reason, hits: [] };
        if (resp.abstained || !resp.hits?.length) return { status: "abstained", hits: [] };
        return {
          status: "hits",
          hits: resp.hits.map((h) => ({
            stable_id: h.provenance.stable_id,
            heading: h.heading_path,
            snippet: String(h.content ?? "").slice(0, 1200)
          }))
        };
      }
    };
  }
  if (env.HANDBOOK_DIR) return localHandbook(resolve(env.HANDBOOK_DIR));
  return {
    kind: "none (set HANDBOOK_MCP_URL or HANDBOOK_DIR)",
    async search() {
      return { status: "unavailable", reason: "no handbook configured", hits: [] };
    }
  };
}

/** Keyword search over a local clone of ai-soc-handbook. stable_id is the page path, as KSOR cites it. */
export function localHandbook(root) {
  const base = existsSync(join(root, "knowledge")) ? root : resolve(root, "..");
  const pages = [];
  const walkDir = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walkDir(p);
      else if (name.endsWith(".md")) {
        const text = readFileSync(p, "utf8");
        const stableId = relative(base, p).replace(/\\/g, "/").replace(/\.md$/, "").toLowerCase();
        const heading = /^#\s+(.+)$/m.exec(text)?.[1] ?? stableId;
        pages.push({ stable_id: stableId, heading, text, words: new Set(text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []) });
      }
    }
  };
  walkDir(join(base, "knowledge"));
  return {
    kind: `local handbook (${pages.length} pages in ${join(base, "knowledge")})`,
    async search(query, k = 5) {
      const terms = [...new Set(query.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])];
      const scored = pages
        .map((p) => ({ p, score: terms.filter((t) => p.words.has(t)).length }))
        .filter((x) => x.score >= Math.min(3, terms.length))
        .sort((a, b) => b.score - a.score)
        .slice(0, k);
      if (!scored.length) return { status: "abstained", hits: [] };
      return {
        status: "hits",
        hits: scored.map(({ p }) => ({ stable_id: p.stable_id, heading: p.heading, snippet: p.text.slice(0, 1200) }))
      };
    }
  };
}
