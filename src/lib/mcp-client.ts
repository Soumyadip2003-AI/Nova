import "server-only";
import { createTool, type Tool } from "@inngest/agent-kit";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { prisma } from "@/lib/db";
import { decryptSecret, isEnvEncryptionConfigured } from "@/lib/env-crypto";
import { createSafeMcpFetch } from "@/lib/mcp-dns";
import { jsonSchemaToZodV4 } from "@/lib/mcp-schema";
import {
  MAX_MCP_TOOL_OUTPUT_CHARS,
  MAX_PROJECT_MCP_SERVERS,
  MAX_TOOLS_PER_MCP_SERVER,
  MAX_TOTAL_MCP_TOOLS,
  type McpTransportValue,
  collectHeaderSecrets,
  parseAuthHeaderInput,
  sanitizeMcpServerName,
  sanitizeMcpToolName,
  truncateMcpOutput,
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

const MAX_TOOL_DESCRIPTION_CHARS = 200;
const MCP_CONNECT_TIMEOUT_MS = 10_000;
const MCP_CALL_TIMEOUT_MS = 25_000;

type ConnectedMcpSession = {
  client: Client;
  transport: StreamableHTTPClientTransport | SSEClientTransport;
  tools: Awaited<ReturnType<Client["listTools"]>>["tools"];
  close: () => Promise<void>;
};

function raceWithSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(
      signal.reason instanceof Error ? signal.reason : new Error("MCP operation timed out."),
    );
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(
        signal.reason instanceof Error ? signal.reason : new Error("MCP operation timed out."),
      );
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

function formatMcpToolResult(rawResult: unknown): string {
  if (!rawResult || typeof rawResult !== "object") {
    return truncateMcpOutput(String(rawResult ?? ""), MAX_MCP_TOOL_OUTPUT_CHARS);
  }

  const result = rawResult as {
    content?: unknown;
    structuredContent?: unknown;
    toolResult?: unknown;
    isError?: boolean;
  };

  let body = "";
  if (Array.isArray(result.content)) {
    const parts: string[] = [];
    for (const item of result.content) {
      if (
        item &&
        typeof item === "object" &&
        (item as { type?: unknown }).type === "text" &&
        typeof (item as { text?: unknown }).text === "string"
      ) {
        parts.push((item as { text: string }).text);
      } else {
        try {
          parts.push(JSON.stringify(item));
        } catch {
          parts.push(String(item));
        }
      }
    }
    body = parts.join("\n").trim();
  }

  if (!body) {
    const fallbackPayload = result.structuredContent ?? result.toolResult ?? result;
    try {
      body =
        typeof fallbackPayload === "string"
          ? fallbackPayload
          : JSON.stringify(fallbackPayload, null, 2);
    } catch {
      body = String(fallbackPayload);
    }
  }

  const formatted = result.isError ? `[MCP tool returned an error]\n${body}` : body;
  return truncateMcpOutput(formatted, MAX_MCP_TOOL_OUTPUT_CHARS);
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

async function connectMcpSession(opts: {
  url: string;
  transport: McpTransportValue;
  headers?: Record<string, string>;
  timeoutMs?: number;
}): Promise<ConnectedMcpSession> {
  const secrets = collectHeaderSecrets(opts.headers);
  const urlCheck = validateMcpServerUrl(opts.url);
  if (!urlCheck.ok) {
    throw new Error(redactSecretTokens(urlCheck.error, secrets));
  }

  const hasHeaders = Boolean(opts.headers && Object.keys(opts.headers).length > 0);
  if (hasHeaders && opts.headers) {
    for (const [k, v] of Object.entries(opts.headers)) {
      if (/[^\x20-\x7E]/.test(k) || /[^\x20-\x7E]/.test(v)) {
        throw new Error("MCP auth headers contain invalid control or non-ASCII characters.");
      }
    }
  }

  const timeoutMs = opts.timeoutMs ?? MCP_CONNECT_TIMEOUT_MS;
  const connectController = new AbortController();
  const connectTimer = setTimeout(() => {
    connectController.abort(new Error(`MCP server timed out after ${timeoutMs}ms.`));
  }, timeoutMs);

  const parsedUrl = new URL(urlCheck.url);
  const safeFetch = createSafeMcpFetch(
    parsedUrl.origin,
    Object.keys(opts.headers ?? {}),
    connectController.signal,
  );
  const requestInit: RequestInit | undefined = hasHeaders
    ? { headers: opts.headers }
    : undefined;

  const client = new Client({
    name: "nova-mcp-client",
    version: "1.0.0",
  });

  const transport =
    opts.transport === "SSE"
      ? new SSEClientTransport(parsedUrl, {
          ...(requestInit ? { requestInit } : {}),
          fetch: safeFetch,
        })
      : new StreamableHTTPClientTransport(parsedUrl, {
          ...(requestInit ? { requestInit } : {}),
          fetch: safeFetch,
        });

  const closeSession = async () => {
    await client.close().catch(() => {});
    await transport.close().catch(() => {});
  };

  try {
    await raceWithSignal(
      client.connect(transport, {
        signal: connectController.signal,
        timeout: timeoutMs,
      }),
      connectController.signal,
    );

    const listResult = await raceWithSignal(
      client.listTools(undefined, {
        signal: connectController.signal,
        timeout: timeoutMs,
      }),
      connectController.signal,
    );

    return {
      client,
      transport,
      tools: listResult.tools ?? [],
      close: closeSession,
    };
  } catch (error) {
    await closeSession();
    const rawMessage =
      error instanceof Error ? error.message : "Could not connect to MCP server.";
    throw new Error(redactSecretTokens(rawMessage, secrets));
  } finally {
    clearTimeout(connectTimer);
  }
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
  const session = await connectMcpSession({
    url: opts.url,
    transport: opts.transport,
    headers: opts.headers,
    timeoutMs: opts.timeoutMs ?? MCP_CONNECT_TIMEOUT_MS,
  });

  try {
    const tools: McpDiscoveredTool[] = session.tools
      .slice(0, MAX_TOTAL_MCP_TOOLS)
      .map((tool) => ({
        name: String(tool.name).slice(0, 120),
        description: (tool.description ?? "").trim().slice(0, MAX_TOOL_DESCRIPTION_CHARS),
      }));

    return { tools };
  } finally {
    await session.close();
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
 * Connects directly to up to `MAX_PROJECT_MCP_SERVERS` owner-scoped HTTPS MCP servers using
 * `@modelcontextprotocol/sdk` `Client` + SSRF/DNS-safe `fetch`, wraps up to 20 tools per server
 * (50 total) as `@inngest/agent-kit` `Tool` instances, and returns a `cleanup` callback.
 */
export async function resolveProjectMcpTools(
  ownerUserId: string,
  enabledMcpIds: string[],
): Promise<{
  tools: Tool.Any[];
  connectedNames: string[];
  cleanup: () => Promise<void>;
}> {
  const uniqueIds = [...new Set(enabledMcpIds)].slice(0, MAX_PROJECT_MCP_SERVERS);
  if (uniqueIds.length === 0) {
    return { tools: [], connectedNames: [], cleanup: async () => {} };
  }

  const rows = await prisma.userMcpServer.findMany({
    where: {
      id: { in: uniqueIds },
      userId: ownerUserId,
    },
  });
  const rowMap = new Map(rows.map((row) => [row.id, row]));

  const sessions: ConnectedMcpSession[] = [];
  const tools: Tool.Any[] = [];
  const connectedNames: string[] = [];
  const usedServerSlugs = new Set<string>();
  const usedToolNames = new Set<string>();

  for (const id of uniqueIds) {
    if (tools.length >= MAX_TOTAL_MCP_TOOLS) break;
    const row = rowMap.get(id);
    if (!row) continue;

    let secrets: string[] = [];

    try {
      const urlCheck = validateMcpServerUrl(row.url);
      if (!urlCheck.ok) {
        console.warn(`[mcp] Skipping MCP server "${row.name}": ${urlCheck.error}`);
        continue;
      }

      const headers = row.authHeaderEnc
        ? decryptStoredMcpHeaders(row.authHeaderEnc)
        : undefined;
      secrets = collectHeaderSecrets(headers);

      const session = await connectMcpSession({
        url: urlCheck.url,
        transport: row.transport,
        headers,
        timeoutMs: MCP_CONNECT_TIMEOUT_MS,
      });

      const remainingSlots = MAX_TOTAL_MCP_TOOLS - tools.length;
      const serverTools = session.tools.slice(
        0,
        Math.min(MAX_TOOLS_PER_MCP_SERVER, remainingSlots),
      );

      if (serverTools.length === 0) {
        await session.close();
        continue;
      }

      sessions.push(session);
      connectedNames.push(row.name);

      const serverSlug = buildUniqueMcpSlug(row.name, usedServerSlugs);
      const serverSecrets = secrets;

      for (const rawTool of serverTools) {
        const rawToolName = String(rawTool.name);
        const safeToolName = sanitizeMcpToolName(
          serverSlug,
          rawToolName,
          usedToolNames,
        );
        const parameters = jsonSchemaToZodV4(rawTool.inputSchema);
        const description =
          (rawTool.description ?? "").trim().slice(0, 500) ||
          `MCP tool "${rawToolName}" from ${row.name}`;

        const wrappedTool = createTool({
          name: safeToolName,
          description,
          parameters,
          handler: async (input, { step }) => {
            const executeCall = async () => {
              const callController = new AbortController();
              const callTimer = setTimeout(() => {
                callController.abort(
                  new Error(
                    `MCP tool "${rawToolName}" timed out after ${MCP_CALL_TIMEOUT_MS}ms.`,
                  ),
                );
              }, MCP_CALL_TIMEOUT_MS);

              try {
                const callResult = await raceWithSignal(
                  session.client.callTool(
                    {
                      name: rawToolName,
                      arguments: (input ?? {}) as Record<string, unknown>,
                    },
                    undefined,
                    {
                      signal: callController.signal,
                      timeout: MCP_CALL_TIMEOUT_MS,
                    },
                  ),
                  callController.signal,
                );
                return formatMcpToolResult(callResult);
              } catch (error) {
                const rawMsg =
                  error instanceof Error ? error.message : "MCP tool call failed.";
                return `MCP tool error (${rawToolName}): ${redactSecretTokens(rawMsg, serverSecrets)}`;
              } finally {
                clearTimeout(callTimer);
              }
            };

            return step
              ? await step.run("mcp-tool", executeCall)
              : await executeCall();
          },
        }) as Tool.Any;

        wrappedTool.strict = false;
        tools.push(wrappedTool);
      }
    } catch (error) {
      const rawMsg =
        error instanceof Error ? error.message : "Could not connect to MCP server.";
      console.warn(
        `[mcp] Skipping MCP server "${row.name}": ${redactSecretTokens(rawMsg, secrets)}`,
      );
    }
  }

  return {
    tools,
    connectedNames,
    cleanup: async () => {
      await Promise.allSettled(sessions.map((session) => session.close()));
    },
  };
}
