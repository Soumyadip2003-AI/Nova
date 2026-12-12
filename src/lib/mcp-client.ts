import "server-only";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { MCP } from "@inngest/agent-kit";
import { prisma } from "@/lib/db";
import { decryptSecret, isEnvEncryptionConfigured } from "@/lib/env-crypto";
import {
  MAX_PROJECT_MCP_SERVERS,
  type McpTransportValue,
  parseAuthHeaderInput,
  sanitizeMcpServerName,
  validateMcpServerUrl,
} from "@/lib/mcp-validation";
import { redactSecretTokens } from "@/lib/publish-helpers";
import {
  CUSTOM_SKILL_PREFIX,
  MAX_PROJECT_SKILLS,
  getBuiltInSkill,
  isBuiltInSkillId,
} from "@/lib/skills-catalog";

export type McpDiscoveredTool = {
  name: string;
  description: string;
};

const MAX_DISCOVERED_TOOLS = 50;
const MAX_TOOL_DESCRIPTION_CHARS = 200;
const MAX_REDIRECT_HOPS = 3;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function collectHeaderSecrets(headers?: Record<string, string>): string[] {
  if (!headers) return [];
  const secrets: string[] = [];
  for (const [key, val] of Object.entries(headers)) {
    const trimmed = val.trim();
    if (!trimmed) continue;
    secrets.push(trimmed, `${key}: ${trimmed}`);
  }
  return secrets;
}

function createSafeMcpFetch(
  initialOrigin: string,
  protectedHeaderNames: string[],
  signal: AbortSignal,
): typeof fetch {
  return async (input, init) => {
    let currentUrl =
      input instanceof Request ? input.url : input instanceof URL ? input.toString() : String(input);

    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
      const check = validateMcpServerUrl(currentUrl);
      if (!check.ok) {
        throw new Error(`Blocked unsafe MCP URL: ${check.error}`);
      }

      const nextOrigin = new URL(check.url).origin;
      const headers = new Headers(init?.headers);
      if (nextOrigin !== initialOrigin) {
        // Never leak user-configured auth credentials on cross-origin redirects.
        headers.delete("authorization");
        headers.delete("x-api-key");
        for (const name of protectedHeaderNames) {
          headers.delete(name);
        }
      }

      const response = await fetch(check.url, {
        ...init,
        headers: nextOrigin === initialOrigin ? init?.headers : headers,
        redirect: "manual",
        signal: init?.signal ?? signal,
      });

      if (!REDIRECT_STATUSES.has(response.status)) {
        return response;
      }

      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => {});
      if (!location) {
        throw new Error(`MCP server returned redirect (${response.status}) without Location.`);
      }

      currentUrl = new URL(location, check.url).toString();
    }

    throw new Error("MCP server exceeded maximum redirect limit.");
  };
}

/**
 * Decrypts and parses stored MCP auth headers. Throws if encryption is missing or payload is invalid.
 */
export function decryptStoredMcpHeaders(
  authHeaderEnc: string | null | undefined,
): Record<string, string> | undefined {
  if (!authHeaderEnc) return undefined;
  if (!isEnvEncryptionConfigured()) {
    throw new Error(
      "NOVA_ENV_ENCRYPTION_KEY is not configured on the server to decrypt MCP auth headers.",
    );
  }
  const decrypted = decryptSecret(authHeaderEnc);
  const parsed = parseAuthHeaderInput(decrypted);
  if (!parsed.ok) {
    throw new Error("Stored MCP auth header configuration is invalid.");
  }
  return Object.keys(parsed.headers).length > 0 ? parsed.headers : undefined;
}

/**
 * Connects to a remote HTTPS MCP server, discovers up to 50 tools, closes the connection,
 * and scrubs any auth header values from thrown errors.
 */
export async function probeMcpServer(opts: {
  url: string;
  transport: McpTransportValue;
  headers?: Record<string, string>;
  timeoutMs?: number;
}): Promise<{ tools: McpDiscoveredTool[] }> {
  const secrets = collectHeaderSecrets(opts.headers);
  const urlCheck = validateMcpServerUrl(opts.url);
  if (!urlCheck.ok) {
    throw new Error(redactSecretTokens(urlCheck.error, secrets));
  }

  const hasHeaders = Boolean(opts.headers && Object.keys(opts.headers).length > 0);
  if (hasHeaders && opts.headers) {
    for (const [k, v] of Object.entries(opts.headers)) {
      if (/[\r\n\0]/.test(k) || /[\r\n\0]/.test(v)) {
        throw new Error("MCP auth headers cannot contain newline or control characters.");
      }
    }
  }

  const timeoutMs = opts.timeoutMs ?? 10_000;
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`MCP server timed out after ${timeoutMs}ms.`));
  }, timeoutMs);

  const parsedUrl = new URL(urlCheck.url);
  const safeFetch = createSafeMcpFetch(
    parsedUrl.origin,
    Object.keys(opts.headers ?? {}),
    controller.signal,
  );
  const requestInit: RequestInit = {
    ...(hasHeaders ? { headers: opts.headers } : {}),
    signal: controller.signal,
  };

  const client = new Client({
    name: "nova-mcp-probe",
    version: "1.0.0",
  });

  let transport: StreamableHTTPClientTransport | SSEClientTransport | null = null;

  try {
    transport =
      opts.transport === "SSE"
        ? new SSEClientTransport(parsedUrl, {
            requestInit,
            fetch: safeFetch,
          })
        : new StreamableHTTPClientTransport(parsedUrl, {
            requestInit,
            fetch: safeFetch,
          });

    await client.connect(transport, {
      signal: controller.signal,
      timeout: timeoutMs,
    });

    const listResult = await client.listTools(undefined, {
      signal: controller.signal,
      timeout: timeoutMs,
    });

    const tools: McpDiscoveredTool[] = (listResult.tools ?? [])
      .slice(0, MAX_DISCOVERED_TOOLS)
      .map((tool) => ({
        name: String(tool.name).slice(0, 120),
        description: (tool.description ?? "").trim().slice(0, MAX_TOOL_DESCRIPTION_CHARS),
      }));

    return { tools };
  } catch (error) {
    const rawMessage =
      error instanceof Error
        ? error.message
        : "Could not connect to MCP server.";
    throw new Error(redactSecretTokens(rawMessage, secrets));
  } finally {
    clearTimeout(timer);
    await client.close().catch(() => {});
    await transport?.close().catch(() => {});
  }
}

/**
 * Validates and deduplicates selected skill IDs (`builtin:*` or `custom:<id>`) and MCP server IDs
 * against records owned by `ownerUserId`.
 */
export async function validateOwnerExtensions(
  ownerUserId: string,
  rawSkills: string[],
  rawMcpIds: string[],
): Promise<
  | { ok: true; enabledSkills: string[]; enabledMcpIds: string[] }
  | { ok: false; error: string }
> {
  const enabledSkills = [...new Set(rawSkills.map((s) => s.trim()).filter(Boolean))];
  const enabledMcpIds = [...new Set(rawMcpIds.map((s) => s.trim()).filter(Boolean))];

  if (enabledSkills.length > MAX_PROJECT_SKILLS) {
    return {
      ok: false,
      error: `A project can enable at most ${MAX_PROJECT_SKILLS} skills.`,
    };
  }
  if (enabledMcpIds.length > MAX_PROJECT_MCP_SERVERS) {
    return {
      ok: false,
      error: `A project can enable at most ${MAX_PROJECT_MCP_SERVERS} MCP servers.`,
    };
  }

  const customIds: string[] = [];
  for (const skillId of enabledSkills) {
    if (isBuiltInSkillId(skillId)) continue;
    if (skillId.startsWith(CUSTOM_SKILL_PREFIX)) {
      const customId = skillId.slice(CUSTOM_SKILL_PREFIX.length);
      if (!customId) {
        return { ok: false, error: "Invalid custom skill identifier." };
      }
      customIds.push(customId);
      continue;
    }
    return { ok: false, error: `Unknown skill "${skillId}".` };
  }

  if (customIds.length > 0) {
    const ownedSkills = await prisma.userSkill.findMany({
      where: {
        userId: ownerUserId,
        id: { in: customIds },
      },
      select: { id: true },
    });
    const ownedSet = new Set(ownedSkills.map((s) => s.id));
    if (customIds.some((id) => !ownedSet.has(id))) {
      return { ok: false, error: "One or more selected skills were not found." };
    }
  }

  if (enabledMcpIds.length > 0) {
    const ownedServers = await prisma.userMcpServer.findMany({
      where: {
        userId: ownerUserId,
        id: { in: enabledMcpIds },
      },
      select: { id: true },
    });
    const ownedSet = new Set(ownedServers.map((s) => s.id));
    if (enabledMcpIds.some((id) => !ownedSet.has(id))) {
      return { ok: false, error: "One or more selected MCP servers were not found." };
    }
  }

  return { ok: true, enabledSkills, enabledMcpIds };
}

/**
 * Resolves up to `MAX_PROJECT_SKILLS` built-in and owner-scoped custom skills into prompt payloads.
 */
export async function resolveProjectSkills(
  ownerUserId: string,
  enabledSkills: string[],
): Promise<Array<{ name: string; instructions: string }>> {
  const uniqueIds = [...new Set(enabledSkills)].slice(0, MAX_PROJECT_SKILLS);
  if (uniqueIds.length === 0) return [];

  const customIds = uniqueIds
    .filter((id) => id.startsWith(CUSTOM_SKILL_PREFIX))
    .map((id) => id.slice(CUSTOM_SKILL_PREFIX.length))
    .filter(Boolean);

  const customMap = new Map<string, { name: string; content: string }>();
  if (customIds.length > 0) {
    const rows = await prisma.userSkill.findMany({
      where: {
        userId: ownerUserId,
        id: { in: customIds },
      },
      select: {
        id: true,
        name: true,
        content: true,
      },
    });
    for (const row of rows) {
      customMap.set(row.id, { name: row.name, content: row.content });
    }
  }

  const resolved: Array<{ name: string; instructions: string }> = [];
  for (const id of uniqueIds) {
    const builtIn = getBuiltInSkill(id);
    if (builtIn) {
      resolved.push({ name: builtIn.name, instructions: builtIn.instructions });
      continue;
    }
    if (id.startsWith(CUSTOM_SKILL_PREFIX)) {
      const custom = customMap.get(id.slice(CUSTOM_SKILL_PREFIX.length));
      if (custom) {
        resolved.push({ name: custom.name, instructions: custom.content });
      }
    }
  }

  return resolved;
}

function buildUniqueMcpSlug(name: string, usedNames: Set<string>): string {
  const base = sanitizeMcpServerName(name);
  if (!usedNames.has(base)) {
    usedNames.add(base);
    return base;
  }

  for (let i = 2; i < 100; i++) {
    const suffix = `_${i}`;
    const candidate = `${base.slice(0, Math.max(1, 24 - suffix.length))}${suffix}`;
    if (!usedNames.has(candidate)) {
      usedNames.add(candidate);
      return candidate;
    }
  }

  const fallback = `mcp_${usedNames.size + 1}`;
  usedNames.add(fallback);
  return fallback;
}

/**
 * Resolves up to `MAX_PROJECT_MCP_SERVERS` owner-scoped MCP servers into AgentKit `MCP.Server` configs,
 * re-validating URLs against SSRF and decrypting optional auth headers at runtime.
 */
export async function resolveProjectMcpServers(
  ownerUserId: string,
  enabledMcpIds: string[],
): Promise<Array<{ id: string; displayName: string; server: MCP.Server }>> {
  const uniqueIds = [...new Set(enabledMcpIds)].slice(0, MAX_PROJECT_MCP_SERVERS);
  if (uniqueIds.length === 0) return [];

  const rows = await prisma.userMcpServer.findMany({
    where: {
      id: { in: uniqueIds },
      userId: ownerUserId,
    },
  });
  const rowMap = new Map(rows.map((row) => [row.id, row]));

  const usedNames = new Set<string>();
  const resolved: Array<{ id: string; displayName: string; server: MCP.Server }> = [];

  for (const id of uniqueIds) {
    const row = rowMap.get(id);
    if (!row) continue;

    const urlCheck = validateMcpServerUrl(row.url);
    if (!urlCheck.ok) {
      console.warn(`[mcp] Skipping MCP server "${row.name}": ${urlCheck.error}`);
      continue;
    }

    let headers: Record<string, string> | undefined;
    if (row.authHeaderEnc) {
      try {
        headers = decryptStoredMcpHeaders(row.authHeaderEnc);
      } catch {
        console.warn(`[mcp] Skipping MCP server "${row.name}": could not decrypt auth headers.`);
        continue;
      }
    }

    const safeName = buildUniqueMcpSlug(row.name, usedNames);
    const requestInit = headers ? { headers } : undefined;

    const transport: MCP.Server["transport"] =
      row.transport === "SSE"
        ? {
            type: "sse",
            url: urlCheck.url,
            ...(requestInit ? { requestInit } : {}),
          }
        : {
            type: "streamable-http",
            url: urlCheck.url,
            ...(requestInit ? { requestInit } : {}),
          };

    resolved.push({
      id: row.id,
      displayName: row.name,
      server: {
        name: safeName,
        transport,
      },
    });
  }

  return resolved;
}
