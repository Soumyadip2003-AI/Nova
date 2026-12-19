import { getNovaRustBridge } from "@/lib/rust-core/bridge";

export type McpTransportValue = "STREAMABLE_HTTP" | "SSE";

export const MAX_PROJECT_MCP_SERVERS = 5;
export const MAX_MCP_AUTH_HEADER_CHARS = 4096;
export const MAX_MCP_AUTH_HEADER_COUNT = 5;
export const MAX_MCP_TOOL_OUTPUT_CHARS = 20_000;
export const MAX_TOOLS_PER_MCP_SERVER = 20;
export const MAX_TOTAL_MCP_TOOLS = 50;

export interface McpPreset {
  id: string;
  name: string;
  url: string;
  transport: McpTransportValue;
  description: string;
}

export const MCP_PRESETS: readonly McpPreset[] = [
  {
    id: "context7",
    name: "Context7 Docs",
    url: "https://mcp.context7.com/mcp",
    transport: "STREAMABLE_HTTP",
    description: "Up-to-date docs & code examples for popular libraries",
  },
  {
    id: "custom-http",
    name: "Custom Streamable HTTP",
    url: "",
    transport: "STREAMABLE_HTTP",
    description: "Connect any remote HTTPS MCP server (Streamable HTTP)",
  },
  {
    id: "custom-sse",
    name: "Custom SSE Server",
    url: "",
    transport: "SSE",
    description: "Connect a legacy remote HTTPS Server-Sent Events MCP endpoint",
  },
] as const;

const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const HEADER_NAME_RE = /^[A-Za-z0-9-]+$/;
// Reject ASCII control characters, non-ASCII/non-ByteString code points (>0x7E) such as U+2028.
const INVALID_HEADER_CHAR_RE = /[^\x20-\x7E]/;
const BLOCKED_AUTH_HEADERS = new Set([
  "host",
  "content-length",
  "transfer-encoding",
  "connection",
]);

function parseIpv4Octets(raw: string): [number, number, number, number] | null {
  const match = raw.match(IPV4_RE);
  if (!match) return null;
  const octets = match.slice(1).map(Number);
  if (octets.some((o) => Number.isNaN(o) || o < 0 || o > 255)) {
    return null;
  }
  return [octets[0], octets[1], octets[2], octets[3]];
}

function isBlockedIpv4Octets(octets: [number, number, number, number]): boolean {
  const [a, b, c] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0.0/24, TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // 224.0.0.0/4 multicast, 240.0.0.0/4 reserved, 255.255.255.255
  return false;
}

/**
 * Parses an IPv6 address (with optional `::` compression and optional embedded IPv4 tail)
 * into its 8 canonical 16-bit hextets. Returns null if malformed.
 */
function parseIpv6Hextets(raw: string): number[] | null {
  const cleaned = raw.replace(/^\[|\]$/g, "").split("%")[0].trim().toLowerCase();
  if (!cleaned || !cleaned.includes(":")) return null;

  const parts = cleaned.split("::");
  if (parts.length > 2) return null;

  const parseSegmentGroup = (segment: string): number[] | null => {
    if (!segment) return [];
    const tokens = segment.split(":");
    const hextets: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (!tok) return null;
      if (tok.includes(".")) {
        if (i !== tokens.length - 1) return null;
        const octets = parseIpv4Octets(tok);
        if (!octets) return null;
        hextets.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        hextets.push(Number.parseInt(tok, 16));
      }
    }
    return hextets;
  };

  if (parts.length === 1) {
    const full = parseSegmentGroup(parts[0]);
    return full && full.length === 8 ? full : null;
  }

  const head = parseSegmentGroup(parts[0]);
  const tail = parseSegmentGroup(parts[1]);
  if (!head || !tail) return null;
  const missing = 8 - (head.length + tail.length);
  if (missing < 1) return null;
  return [...head, ...new Array<number>(missing).fill(0), ...tail];
}

function isBlockedIpv6Hextets(hextets: number[]): boolean {
  const [h0, h1, h2] = hextets;

  // Strictly restrict IPv6 addresses to global unicast (2000::/3).
  // This blocks ::, ::1, ::/96 (IPv4-compatible), ::ffff:0:0/96 (IPv4-mapped),
  // 64:ff9b::/96 (NAT64), 100::/64 (discard), fc00::/7 (ULA/AWS IPv6 metadata),
  // fe80::/10 (link-local), and ff00::/8 (multicast).
  if ((h0 & 0xe000) !== 0x2000) {
    return true;
  }

  // Block transition / non-routable / documentation prefixes inside 2000::/3:
  if (h0 === 0x2002) return true; // 2002::/16 (6to4 tunneling)
  if (h0 === 0x2001 && h1 === 0x0000) return true; // 2001::/32 (Teredo)
  if (h0 === 0x2001 && h1 === 0x0db8) return true; // 2001:db8::/32 (documentation)
  if (h0 === 0x2001 && h1 === 0x0002 && h2 === 0x0000) return true; // 2001:2::/48 (benchmarking)
  if (h0 === 0x2001 && (h1 & 0xfff0) === 0x0010) return true; // 2001:10::/28 (ORCHID)
  if (h0 === 0x3fff && (h1 & 0xf000) === 0x0000) return true; // 3fff::/20 (documentation)

  return false;
}

/**
 * Returns true if the given IPv4 or IPv6 literal is loopback, private, link-local,
 * CGNAT, metadata, transition-tunnel, multicast, or otherwise non-public.
 */
export function isBlockedIpAddress(ip: string): boolean {
  const rust = getNovaRustBridge();
  if (rust) return rust.isBlockedIpAddress(ip);
  const cleaned = ip.replace(/^\[|\]$/g, "").trim().toLowerCase();
  if (!cleaned) return true;

  if (cleaned.includes(":")) {
    const hextets = parseIpv6Hextets(cleaned);
    if (!hextets) return true;
    return isBlockedIpv6Hextets(hextets);
  }

  const octets = parseIpv4Octets(cleaned);
  if (!octets) return true;
  return isBlockedIpv4Octets(octets);
}

function isBlockedMcpHostname(rawHostname: string): boolean {
  const host = rawHostname
    .replace(/^\[|\]$/g, "")
    .trim()
    .replace(/\.+$/, "")
    .toLowerCase();

  if (!host || host.includes("..")) {
    return true;
  }

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".arpa") ||
    host.endsWith(".localdomain")
  ) {
    return true;
  }

  if (host.includes(":")) {
    return isBlockedIpAddress(host);
  }

  if (IPV4_RE.test(host)) {
    return isBlockedIpAddress(host);
  }

  if (!host.includes(".") || /^\d+$/.test(host)) {
    return true;
  }

  return false;
}

/**
 * Validates and canonicalizes a remote HTTPS MCP server URL with strict SSRF guards.
 * Rejects non-HTTPS schemes, embedded credentials, percent-encoded hosts, private/loopback/
 * link-local/CGNAT/metadata IPv4 & IPv6 addresses, and single-label or internal hosts.
 */
export function validateMcpServerUrl(
  raw: string,
): { ok: true; url: string } | { ok: false; error: string } {
  const rust = getNovaRustBridge();
  if (rust) return rust.validateMcpServerUrl(raw);
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: "MCP server URL is required." };
  }
  if (trimmed.length > 2048) {
    return { ok: false, error: "MCP server URL is too long." };
  }
  if (/[\x00-\x1f\x7f\s]/.test(trimmed)) {
    return { ok: false, error: "MCP server URL contains invalid whitespace or control characters." };
  }

  const lower = trimmed.toLowerCase();
  if (!lower.startsWith("https://")) {
    return { ok: false, error: "MCP server URL must use https://." };
  }

  const afterScheme = trimmed.slice("https://".length);
  const authorityEnd = afterScheme.search(/[/?#]/);
  const rawAuthority = authorityEnd === -1 ? afterScheme : afterScheme.slice(0, authorityEnd);
  if (!rawAuthority) {
    return { ok: false, error: "MCP server URL must include a host." };
  }
  if (rawAuthority.includes("@")) {
    return { ok: false, error: "MCP server URL must not contain embedded credentials." };
  }
  if (rawAuthority.includes("%")) {
    return { ok: false, error: "MCP server host cannot contain percent-encoded characters." };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Enter a valid HTTPS MCP server URL." };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, error: "MCP server URL must use https://." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "MCP server URL must not contain embedded credentials." };
  }

  const rawHost = parsed.host;
  const rawHostname = parsed.hostname.replace(/^\[|\]$/g, "").trim();
  if (!rawHostname) {
    return { ok: false, error: "MCP server URL must include a host." };
  }
  if (rawHost.includes("%") || rawHostname.includes("%")) {
    return { ok: false, error: "MCP server host cannot contain percent-encoded characters." };
  }

  // Re-parse under https:// so WHATWG normalizes shorthand, octal, hex, and decimal IPv4 aliases.
  let normalizedHostname: string;
  try {
    const special = new URL(`https://${rawHost}`);
    normalizedHostname = special.hostname
      .replace(/^\[|\]$/g, "")
      .replace(/\.+$/, "")
      .toLowerCase();
  } catch {
    return { ok: false, error: "MCP server URL contains an invalid host." };
  }

  if (!normalizedHostname || normalizedHostname.includes("%")) {
    return { ok: false, error: "MCP server URL contains an invalid host." };
  }

  if (isBlockedMcpHostname(normalizedHostname)) {
    return {
      ok: false,
      error: "MCP server host cannot point to localhost, private networks, or cloud metadata addresses.",
    };
  }

  parsed.hostname = normalizedHostname.includes(":")
    ? `[${normalizedHostname}]`
    : normalizedHostname;

  return { ok: true, url: parsed.toString() };
}

/**
 * Returns a clean lowercase `[a-z0-9_]` slug (`1..24` chars, fallback `"mcp"`)
 * for tool naming across OpenAI, Anthropic, and Gemini schemas.
 */
export function sanitizeMcpServerName(name: string): string {
  const rust = getNovaRustBridge();
  if (rust) return rust.sanitizeMcpServerName(name);
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24)
    .replace(/_+$/g, "");

  return slug || "mcp";
}

function hasInvalidHeaderChars(value: string): boolean {
  return INVALID_HEADER_CHAR_RE.test(value);
}

/**
 * Parses optional MCP authentication header input.
 * Accepts:
 * - empty string -> `{}`
 * - JSON object (`{"Authorization":"Bearer ..."}`)
 * - `"Header-Name: value"`
 * - `"Bearer <token>"` shorthand
 * Rejects CR/LF/NUL, control chars, and non-ASCII/non-ByteString characters everywhere.
 */
export function parseAuthHeaderInput(
  raw: string,
): { ok: true; headers: Record<string, string> } | { ok: false; error: string } {
  const rust = getNovaRustBridge();
  if (rust) return rust.parseAuthHeaderInput(raw);
  if (hasInvalidHeaderChars(raw)) {
    return {
      ok: false,
      error: "Auth header input cannot contain newline, control, or non-ASCII characters.",
    };
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, headers: {} };
  }

  if (trimmed.length > MAX_MCP_AUTH_HEADER_CHARS) {
    return {
      ok: false,
      error: `Auth header input must be at most ${MAX_MCP_AUTH_HEADER_CHARS} characters.`,
    };
  }

  if (trimmed.startsWith("{")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return { ok: false, error: "Invalid JSON auth header object." };
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        ok: false,
        error: "JSON auth headers must be an object mapping header names to values.",
      };
    }

    const entries = Object.entries(parsed as Record<string, unknown>);
    if (entries.length === 0) {
      return { ok: true, headers: {} };
    }
    if (entries.length > MAX_MCP_AUTH_HEADER_COUNT) {
      return {
        ok: false,
        error: `At most ${MAX_MCP_AUTH_HEADER_COUNT} auth headers are supported per server.`,
      };
    }

    const headers: Record<string, string> = {};
    const seenLower = new Set<string>();
    let totalChars = 0;

    for (const [rawKey, rawVal] of entries) {
      if (hasInvalidHeaderChars(rawKey)) {
        return {
          ok: false,
          error: "Header name contains invalid control or non-ASCII characters.",
        };
      }
      const key = rawKey.trim();
      if (!HEADER_NAME_RE.test(key) || key.length > 128) {
        return {
          ok: false,
          error: `Invalid HTTP header name "${rawKey}".`,
        };
      }
      if (BLOCKED_AUTH_HEADERS.has(key.toLowerCase())) {
        return {
          ok: false,
          error: `Header "${key}" cannot be overridden.`,
        };
      }
      if (seenLower.has(key.toLowerCase())) {
        return {
          ok: false,
          error: `Duplicate header "${key}" is not allowed.`,
        };
      }
      if (typeof rawVal !== "string") {
        return {
          ok: false,
          error: `Header "${key}" value must be a string.`,
        };
      }
      if (hasInvalidHeaderChars(rawVal)) {
        return {
          ok: false,
          error: `Header "${key}" value contains invalid control or non-ASCII characters.`,
        };
      }
      const value = rawVal.trim();
      if (!value) {
        return {
          ok: false,
          error: `Header "${key}" value cannot be empty.`,
        };
      }
      seenLower.add(key.toLowerCase());
      totalChars += key.length + value.length;
      headers[key] = value;
    }

    if (totalChars > MAX_MCP_AUTH_HEADER_CHARS) {
      return {
        ok: false,
        error: `Total auth header size must be at most ${MAX_MCP_AUTH_HEADER_CHARS} characters.`,
      };
    }

    return { ok: true, headers };
  }

  const bearerMatch = trimmed.match(/^Bearer\s+(\S+)$/i);
  if (bearerMatch) {
    return {
      ok: true,
      headers: { Authorization: `Bearer ${bearerMatch[1]}` },
    };
  }

  const colonIdx = trimmed.indexOf(":");
  if (colonIdx > 0) {
    const rawKey = trimmed.slice(0, colonIdx);
    if (hasInvalidHeaderChars(rawKey)) {
      return {
        ok: false,
        error: "Header name contains invalid control or non-ASCII characters.",
      };
    }
    const key = rawKey.trim();
    const value = trimmed.slice(colonIdx + 1).trim();
    if (!HEADER_NAME_RE.test(key) || key.length > 128) {
      return {
        ok: false,
        error: "Invalid header name. Use letters, numbers, and hyphens only.",
      };
    }
    if (BLOCKED_AUTH_HEADERS.has(key.toLowerCase())) {
      return {
        ok: false,
        error: `Header "${key}" cannot be overridden.`,
      };
    }
    if (!value) {
      return { ok: false, error: `Header "${key}" value cannot be empty.` };
    }
    return {
      ok: true,
      headers: { [key]: value },
    };
  }

  return {
    ok: false,
    error:
      'Enter "Bearer <token>", "Header-Name: value", or a JSON object like {"Authorization":"Bearer ..."}.',
  };
}

/**
 * Sanitizes an MCP tool name strictly to `/^[a-zA-Z0-9_-]{1,64}$/` using the prefix
 * `mcp_${serverSlug}_` and deduplicating collisions cleanly within the 64-character limit.
 */
export function sanitizeMcpToolName(
  serverSlug: string,
  rawToolName: string,
  usedNames?: Set<string>,
): string {
  const rust = getNovaRustBridge();
  if (rust) return rust.sanitizeMcpToolName(serverSlug, rawToolName, usedNames);
  const cleanServer = sanitizeMcpServerName(serverSlug);
  const cleanTool =
    rawToolName
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_+|_+$/g, "") || "tool";

  const prefix = `mcp_${cleanServer}_`;
  const rawCombined = `${prefix}${cleanTool}`;
  let base = rawCombined.slice(0, 64).replace(/[_-]+$/, "");
  if (!base) {
    base = `${prefix}tool`.slice(0, 64);
  }

  if (!usedNames) {
    return base;
  }

  if (!usedNames.has(base)) {
    usedNames.add(base);
    return base;
  }

  for (let i = 2; i < 1000; i++) {
    const suffix = `_${i}`;
    const candidate = `${base.slice(0, Math.max(1, 64 - suffix.length))}${suffix}`;
    if (!usedNames.has(candidate)) {
      usedNames.add(candidate);
      return candidate;
    }
  }

  const fallback = `${prefix}${Date.now().toString(36)}`.slice(0, 64);
  usedNames.add(fallback);
  return fallback;
}

/**
 * Collects full header values, `Key: Value` pairs, and raw Bearer/Basic credential portions
 * (>= 8 chars) for secret scrubbing in error messages and logs.
 */
export function collectHeaderSecrets(headers?: Record<string, string>): string[] {
  const rust = getNovaRustBridge();
  if (rust) return rust.collectHeaderSecrets(headers);
  if (!headers) return [];
  const secrets = new Set<string>();
  for (const [key, val] of Object.entries(headers)) {
    const trimmed = val.trim();
    if (!trimmed) continue;
    secrets.add(trimmed);
    secrets.add(`${key}: ${trimmed}`);
    const schemeMatch = trimmed.match(/^(?:Bearer|Basic)\s+(\S+)$/i);
    if (schemeMatch && schemeMatch[1].length >= 8) {
      secrets.add(schemeMatch[1]);
    }
  }
  return [...secrets];
}

/**
 * Truncates oversized MCP tool outputs cleanly so a single tool response cannot exhaust model context.
 */
export function truncateMcpOutput(
  raw: string,
  maxChars: number = MAX_MCP_TOOL_OUTPUT_CHARS,
): string {
  const rust = getNovaRustBridge();
  if (rust) return rust.truncateMcpOutput(raw, maxChars);
  if (raw.length <= maxChars) return raw;
  const marker = "\n...[truncated]";
  const budget = Math.max(0, maxChars - marker.length);
  return `${raw.slice(0, budget)}${marker}`;
}

