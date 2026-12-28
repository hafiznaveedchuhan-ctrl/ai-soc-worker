// Masking before any model call: a JavaScript port of backend/packages/soc-shared/src/soc_shared/masking.
// Users, hosts, IPs and emails become <USER-1>, <HOST-2>, <IP-3>, <EMAIL-4>. Secret fields are dropped.
// The MaskMap is the only place raw values live. It is saved to the run's local state folder (never sent
// to a model) so a resumed run can still unmask the note for the human analyst.
import { BlockList, isIP } from "node:net";

export const Kind = Object.freeze({ IP: "IP", USER: "USER", HOST: "HOST", EMAIL: "EMAIL" });

export const TOKEN_RE = /<(?:IP|USER|HOST|EMAIL)-\d+>/g;
const EMAIL_RE = /(?<![\w.%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![\w-])/g;
const DOMAIN_USER_RE =
  /(?<![\w\\/:.-])(?<domain>[A-Z0-9][A-Z0-9-]{0,14})\\(?<user>[A-Za-z0-9._$-]{0,63}[A-Za-z0-9_$-])(?![\w\\$-]|\.[\w\\$-])/g;
const IPV6_CANDIDATE_RE = /(?<![\w:.])(?:[0-9A-Fa-f]{0,4}:){2,7}(?:(?:\d{1,3}\.){3}\d{1,3}|[0-9A-Fa-f]{0,4})(?![\w:])/g;
const IPV4_CANDIDATE_RE = /(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?!\w|\.\d|\/\d)/g;
const INTERNAL_SUFFIXES = ["local", "lan", "corp", "internal", "intra", "home.arpa"];
const FQDN_RE = new RegExp(
  `(?<![\\w.-])(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\\.)+(?:${INTERNAL_SUFFIXES.map(esc).join("|")})(?![\\w-])`,
  "gi"
);
const SECRET_KEY_RE =
  /^(?:.*pass(?:word|wd)?.*|pwd|.*secret.*|api_?key|.*(?:access|auth|refresh|bearer)_?token|.*(?:ntlm|lm)_?hash)$/i;
const MIN_FREE_TEXT_LEN = 3;

export const WELL_KNOWN_PRINCIPALS = new Set(
  [
    "SYSTEM", "LOCAL SERVICE", "NETWORK SERVICE", "ANONYMOUS LOGON", "Administrator", "Guest", "DefaultAccount",
    "krbtgt", "root", "Administrators", "Domain Admins", "Enterprise Admins", "Schema Admins", "Backup Operators",
    "Remote Desktop Users", "Users", "-", ""
  ].map((s) => s.toLowerCase())
);

const KEY_KINDS = new Map([
  ...["ip", "srcip", "dstip", "src_ip", "dst_ip", "ipaddress", "sourceip", "destinationip", "client_ip", "remote_ip"].map((k) => [k, Kind.IP]),
  ...["srcuser", "dstuser", "user", "username", "targetusername", "subjectusername", "uname", "uname_after", "accountname"].map((k) => [k, Kind.USER]),
  ...["hostname", "computer", "workstationname", "sourcehostname", "destinationhostname", "targetdomainname", "subjectdomainname"].map((k) => [k, Kind.HOST])
]);
const PATH_KINDS = new Map([["agent.name", Kind.HOST], ["manager.name", Kind.HOST]]);
const UNMASKED_TOP_LEVEL = new Set(["id", "timestamp", "rule"]);

function esc(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// ---- IPs -----------------------------------------------------------------------------------------
export function parseIp(value) {
  let v = String(value).trim();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(v);
  if (mapped) v = mapped[1];
  const version = isIP(v);
  if (!version) return null;
  return { address: version === 6 ? v.toLowerCase() : v, version };
}

const lists = {
  documentation: block([["192.0.2.0", 24, "ipv4"], ["198.51.100.0", 24, "ipv4"], ["203.0.113.0", 24, "ipv4"], ["2001:db8::", 32, "ipv6"]]),
  private: [
    ["10.0.0.0/8", block([["10.0.0.0", 8, "ipv4"]])],
    ["172.16.0.0/12", block([["172.16.0.0", 12, "ipv4"]])],
    ["192.168.0.0/16", block([["192.168.0.0", 16, "ipv4"]])],
    ["fc00::/7", block([["fc00::", 7, "ipv6"]])]
  ],
  special: [
    ["shared-cgnat", block([["100.64.0.0", 10, "ipv4"]])],
    ["loopback", block([["127.0.0.0", 8, "ipv4"], ["::1", 128, "ipv6"]])],
    ["link-local", block([["169.254.0.0", 16, "ipv4"], ["fe80::", 10, "ipv6"]])],
    ["multicast", block([["224.0.0.0", 4, "ipv4"], ["ff00::", 8, "ipv6"]])],
    ["unspecified", block([["0.0.0.0", 32, "ipv4"], ["::", 128, "ipv6"]])],
    ["reserved", block([["0.0.0.0", 8, "ipv4"], ["240.0.0.0", 4, "ipv4"], ["192.0.0.0", 24, "ipv4"], ["198.18.0.0", 15, "ipv4"]])]
  ]
};
function block(entries) {
  const b = new BlockList();
  for (const [net, prefix, type] of entries) b.addSubnet(net, prefix, type);
  return b;
}

/** "public", "private <CIDR>", "special <kind>" or "invalid" — same answers as soc_shared.masking.classify_ip. */
export function classifyIp(value) {
  const ip = parseIp(value);
  if (!ip) return "invalid";
  const type = ip.version === 6 ? "ipv6" : "ipv4";
  if (lists.documentation.check(ip.address, type)) return "special documentation";
  for (const [cidr, b] of lists.private) if (b.check(ip.address, type)) return `private ${cidr}`;
  for (const [name, b] of lists.special) if (b.check(ip.address, type)) return `special ${name}`;
  return "public";
}

// ---- MaskMap ---------------------------------------------------------------------------------------
function normalise(kind, value) {
  const v = String(value).trim();
  if (kind === Kind.IP) return parseIp(v)?.address ?? v;
  return v.toLowerCase();
}

export class MaskMap {
  constructor(saved) {
    this.byKey = new Map();
    this.valueByToken = new Map();
    this.kindByToken = new Map();
    this.count = { IP: 0, USER: 0, HOST: 0, EMAIL: 0 };
    for (const { token, kind, value } of saved ?? []) {
      this.byKey.set(`${kind}|${normalise(kind, value)}`, token);
      this.valueByToken.set(token, value);
      this.kindByToken.set(token, kind);
      this.count[kind] = Math.max(this.count[kind], Number(/-(\d+)>$/.exec(token)[1]));
    }
  }
  tokenFor(kind, value) {
    const key = `${kind}|${normalise(kind, value)}`;
    let token = this.byKey.get(key);
    if (!token) {
      this.count[kind] += 1;
      token = `<${kind}-${this.count[kind]}>`;
      this.byKey.set(key, token);
      this.valueByToken.set(token, String(value).trim());
      this.kindByToken.set(token, kind);
    }
    return token;
  }
  valueOf(token) {
    return this.valueByToken.get(token);
  }
  tokens(kind) {
    return [...this.kindByToken].filter(([, k]) => !kind || k === kind).map(([t]) => t);
  }
  knownValues(kind) {
    return this.tokens(kind).map((t) => [this.valueByToken.get(t), t]);
  }
  toJSON() {
    return this.tokens().map((token) => ({ token, kind: this.kindByToken.get(token), value: this.valueByToken.get(token) }));
  }
  toString() {
    return `MaskMap(${Object.entries(this.count).map(([k, n]) => `${k}=${n}`).join(", ")})`;
  }
}

// ---- free text --------------------------------------------------------------------------------------
function outsideTokens(text, fn) {
  const re = new RegExp(TOKEN_RE.source, "g");
  let out = "";
  let last = 0;
  for (const m of text.matchAll(re)) {
    out += fn(text.slice(last, m.index)) + m[0];
    last = m.index + m[0].length;
  }
  return out + fn(text.slice(last));
}

export function maskDomainUser(domain, user, map) {
  if (WELL_KNOWN_PRINCIPALS.has(user.toLowerCase())) return `${domain}\\${user}`;
  const d = map.tokenFor(Kind.HOST, domain);
  const u = user.endsWith("$") ? map.tokenFor(Kind.HOST, user.slice(0, -1)) + "$" : map.tokenFor(Kind.USER, user);
  return `${d}\\${u}`;
}

function learned(map, kind) {
  const values = [...new Set(map.knownValues(kind).map(([v]) => v).filter((v) => v.length >= MIN_FREE_TEXT_LEN))].sort(
    (a, b) => b.length - a.length
  );
  if (!values.length) return (s) => s;
  const re = new RegExp(`(?<![\\w.-])(?:${values.map(esc).join("|")})(?![\\w-]|\\.\\w)`, "gi");
  return (s) => s.replace(re, (m) => map.tokenFor(kind, m));
}

export function maskText(text, map) {
  const ips = (re) => (s) => s.replace(new RegExp(re.source, "g"), (m) => (parseIp(m) ? map.tokenFor(Kind.IP, m) : m));
  const steps = [
    () => (s) => s.replace(new RegExp(EMAIL_RE.source, "g"), (m) => map.tokenFor(Kind.EMAIL, m)),
    () => (s) => s.replace(new RegExp(DOMAIN_USER_RE.source, "g"), (...a) => maskDomainUser(a.at(-1).domain, a.at(-1).user, map)),
    () => ips(IPV6_CANDIDATE_RE),
    () => ips(IPV4_CANDIDATE_RE),
    () => (s) => s.replace(new RegExp(FQDN_RE.source, "gi"), (m) => map.tokenFor(Kind.HOST, m)),
    () => learned(map, Kind.HOST),
    () => learned(map, Kind.USER)
  ];
  for (const make of steps) text = outsideTokens(text, make());
  return text;
}

export function unmask(text, map) {
  return text.replace(new RegExp(TOKEN_RE.source, "g"), (t) => map.valueOf(t) ?? t);
}

/** Raw IPs or emails still present outside tokens. Never log the result. */
export function findUnmaskedPii(text) {
  const stripped = text.replace(new RegExp(TOKEN_RE.source, "g"), " ");
  const hits = [...stripped.matchAll(new RegExp(EMAIL_RE.source, "g"))].map((m) => m[0]);
  for (const re of [IPV6_CANDIDATE_RE, IPV4_CANDIDATE_RE]) {
    for (const m of stripped.matchAll(new RegExp(re.source, "g"))) if (parseIp(m[0])) hits.push(m[0]);
  }
  return hits;
}

// ---- whole alert -----------------------------------------------------------------------------------
function maskField(kind, value, map) {
  if (WELL_KNOWN_PRINCIPALS.has(value.trim().toLowerCase())) return value;
  if (kind === Kind.IP) return parseIp(value) ? map.tokenFor(Kind.IP, value) : maskText(value, map);
  if (kind === Kind.USER) {
    if (value.includes("\\")) {
      const i = value.indexOf("\\");
      return maskDomainUser(value.slice(0, i), value.slice(i + 1), map);
    }
    if (value.endsWith("$")) return map.tokenFor(Kind.HOST, value.slice(0, -1)) + "$";
  }
  return map.tokenFor(kind, value);
}

function walk(node, path, fn) {
  if (Array.isArray(node)) return node.map((v) => fn(path, v));
  if (node && typeof node === "object") {
    return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, fn(path ? `${path}.${k}` : k, v)]));
  }
  return node;
}

function stripUndefined(node) {
  if (Array.isArray(node)) return node.map(stripUndefined);
  if (node && typeof node === "object") {
    return Object.fromEntries(Object.entries(node).filter(([, v]) => v !== undefined).map(([k, v]) => [k, stripUndefined(v)]));
  }
  return node;
}

/** Mask a raw Wazuh alert. Returns { payload, ipContext, droppedFields }; `map` keeps the raw values. */
export function maskAlert(alert, map) {
  const dropped = [];
  const pass1 = (path, value) => {
    const key = path.split(".").at(-1);
    if (value && typeof value === "object") return walk(value, path, pass1);
    if (SECRET_KEY_RE.test(key)) {
      dropped.push(path);
      return undefined;
    }
    const kind = PATH_KINDS.get(path) ?? KEY_KINDS.get(key.toLowerCase());
    if (kind && typeof value === "string") return maskField(kind, value, map);
    return value;
  };
  const pass2 = (path, value) => {
    if (value && typeof value === "object") return walk(value, path, pass2);
    return typeof value === "string" ? maskText(value, map) : value;
  };
  const kept = Object.fromEntries(Object.entries(alert).filter(([k]) => UNMASKED_TOP_LEVEL.has(k)));
  let rest = Object.fromEntries(Object.entries(alert).filter(([k]) => !UNMASKED_TOP_LEVEL.has(k)));
  rest = stripUndefined(walk(walk(rest, "", pass1), "", pass2));
  const payload = { ...kept, ...rest };
  const present = JSON.stringify(payload);
  const ipContext = Object.fromEntries(
    map.tokens(Kind.IP).filter((t) => present.includes(t)).map((t) => [t, classifyIp(map.valueOf(t) ?? "")])
  );
  return { payload, ipContext, droppedFields: dropped };
}
