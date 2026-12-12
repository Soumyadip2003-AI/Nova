export type McpTransportValue = "STREAMABLE_HTTP" | "SSE";

export const MAX_PROJECT_MCP_SERVERS = 5;
export const MAX_MCP_AUTH_HEADER_CHARS = 4096;
export const MAX_MCP_AUTH_HEADER_COUNT = 5;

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
const BLOCKED_AUTH_HEADERS = new Set([
  "host",
  "content-length",
  "transfer-encoding",
  "connection",
]);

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

  const ipv4Match = host.match(IPV4_RE);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map(Number);
    if (octets.some((o) => Number.isNaN(o) || o < 0 || o > 255)) {
      return true;
    }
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

  if (host.includes(":")) {
    if (
      host === "::1" ||
      host === "::" ||
      host.startsWith("::ffff:") ||
      host.startsWith("64:ff9b:") ||
      host.startsWith("100::") ||
      /^fe[89ab][0-9a-f]:/i.test(host) ||
      /^f[cd][0-9a-f]{2}:/i.test(host) ||
      /^ff[0-9a-f]{2}:/i.test(host)
    ) {
      return true;
    }
    return false;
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
 * so AgentKit's `${server.name}-${tool.name}` identifier satisfies model tool naming rules.
 */
export function sanitizeMcpServerName(name: string): string {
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

function hasInvalidControlChars(value: string): boolean {
  return /[\r\n\0]/.test(value);
}

/**
 * Parses optional MCP authentication header input.
 * Accepts:
 * - empty string -> `{}`
 * - JSON object (`{"Authorization":"Bearer ..."}`)
 * - `"Header-Name: value"`
 * - `"Bearer <token>"` shorthand
 * Rejects CR/LF/NUL characters anywhere to prevent header injection.
 */
export function parseAuthHeaderInput(
  raw: string,
): { ok: true; headers: Record<string, string> } | { ok: false; error: string } {
  if (hasInvalidControlChars(raw)) {
    return {
      ok: false,
      error: "Auth header input cannot contain newline or control characters.",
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
      if (hasInvalidControlChars(rawVal)) {
        return {
          ok: false,
          error: `Header "${key}" value contains invalid control characters.`,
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
    const key = trimmed.slice(0, colonIdx).trim();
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
