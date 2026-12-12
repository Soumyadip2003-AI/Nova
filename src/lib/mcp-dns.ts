import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isBlockedIpAddress, validateMcpServerUrl } from "@/lib/mcp-validation";

const MAX_REDIRECT_HOPS = 3;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export type DnsLookupFn = (hostname: string) => Promise<Array<{ address: string }>>;

async function defaultDnsLookup(hostname: string): Promise<Array<{ address: string }>> {
  return lookup(hostname, { all: true });
}

/**
 * Re-validates a remote MCP URL syntactically and resolves any non-IP hostname via DNS,
 * blocking all private, loopback, link-local, CGNAT, metadata, and non-global-unicast IPv6 records.
 */
export async function assertPublicMcpUrl(
  rawUrl: string,
  lookupFn: DnsLookupFn = defaultDnsLookup,
): Promise<string> {
  const check = validateMcpServerUrl(rawUrl);
  if (!check.ok) {
    throw new Error(`Blocked unsafe MCP URL: ${check.error}`);
  }

  const parsed = new URL(check.url);
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "");
  if (isIP(hostname) !== 0) {
    if (isBlockedIpAddress(hostname)) {
      throw new Error(`Blocked MCP host "${hostname}": restricted IP address.`);
    }
    return check.url;
  }

  let records: Array<{ address: string }>;
  try {
    records = await lookupFn(hostname);
  } catch {
    throw new Error(`Could not resolve MCP host "${hostname}".`);
  }

  if (!Array.isArray(records) || records.length === 0) {
    throw new Error(`Could not resolve MCP host "${hostname}".`);
  }

  for (const record of records) {
    if (isBlockedIpAddress(record.address)) {
      throw new Error(
        `Blocked MCP host "${hostname}" resolving to a restricted or private IP address.`,
      );
    }
  }

  return check.url;
}

/**
 * Wraps `fetch` with per-hop URL + DNS SSRF validation, manual redirect handling,
 * cross-origin auth header stripping, and composite timeout/cancellation signals.
 */
export function createSafeMcpFetch(
  initialOrigin: string,
  protectedHeaderNames: string[],
  timeoutSignal: AbortSignal,
  deps?: {
    fetchImpl?: typeof fetch;
    lookupFn?: DnsLookupFn;
  },
): typeof fetch {
  const fetchImpl = deps?.fetchImpl ?? fetch;
  const lookupFn = deps?.lookupFn ?? defaultDnsLookup;

  return async (input, init) => {
    let currentUrl =
      input instanceof Request
        ? input.url
        : input instanceof URL
          ? input.toString()
          : String(input);

    const combinedSignal = init?.signal
      ? AbortSignal.any([timeoutSignal, init.signal])
      : timeoutSignal;

    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
      const safeUrl = await assertPublicMcpUrl(currentUrl, lookupFn);
      const nextOrigin = new URL(safeUrl).origin;

      let headersToSend = init?.headers;
      if (nextOrigin !== initialOrigin) {
        const sanitizedHeaders = new Headers(init?.headers);
        sanitizedHeaders.delete("authorization");
        sanitizedHeaders.delete("x-api-key");
        for (const name of protectedHeaderNames) {
          sanitizedHeaders.delete(name);
        }
        headersToSend = sanitizedHeaders;
      }

      const response = await fetchImpl(safeUrl, {
        ...init,
        headers: headersToSend,
        redirect: "manual",
        signal: combinedSignal,
      });

      if (!REDIRECT_STATUSES.has(response.status)) {
        return response;
      }

      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => {});
      if (!location) {
        throw new Error(`MCP server returned redirect (${response.status}) without Location.`);
      }

      currentUrl = new URL(location, safeUrl).toString();
    }

    throw new Error("MCP server exceeded maximum redirect limit.");
  };
}
