import {
  type Agent,
  type AgentResult,
  createAgent,
  createNetwork,
  createState,
  type MCP,
  type Message,
  type Network,
  type NetworkRun,
  type TextMessage,
  type Tool,
} from "@inngest/agent-kit";

export type AgentRole = "architect" | "backend" | "frontend";

export interface ArchitecturePlan {
  raw: string;
  needsBackend: boolean;
  tables: string[];
  apiRoutes: string[];
  pages: string[];
  packages: string[];
}

export interface MultiAgentState {
  summary: string;
  files: { [path: string]: string };
  dependenciesChanged?: boolean;
  /** Set after architect runs (or skipped for trivial follow-up edits). */
  plan?: ArchitecturePlan | null;
  architectAttempted?: boolean;
  backendDone?: boolean;
  backendAttempted?: boolean;
  /** Active role used for thinking UI transitions. */
  activeRole?: AgentRole;
  /** True when this build should bypass architect/backend and go straight to frontend. */
  fastPath?: boolean;
}

export interface MultiAgentTools {
  terminal: Tool.Any;
  createOrUpdateFiles: Tool.Any;
  readFiles: Tool.Any;
}

export interface CreateMultiAgentNetworkOptions {
  model: NonNullable<Agent.Constructor<MultiAgentState>["model"]>;
  baseSystemPrompt: string;
  tools: MultiAgentTools;
  mcpServers?: MCP.Server[];
  fastPath: boolean;
  onThought: (line: string) => Promise<void>;
  onPhaseChange: (role: AgentRole) => Promise<void>;
}

export interface MultiAgentNetworkBundle {
  network: Network<MultiAgentState>;
  frontendAgent: Agent<MultiAgentState>;
}

const ARCHITECT_AGENT_NAME = "architect-agent";
const BACKEND_AGENT_NAME = "backend-agent";
const FRONTEND_AGENT_NAME = "frontend-agent";

const MAX_ARCHITECT_TURNS = 6;
const MAX_BACKEND_TURNS = 18;
const FAST_PATH_MAX_PROMPT_CHARS = 220;

const FULL_STACK_FOLLOWUP_RE =
  /(?:\/api\/|\b(?:backend|back-end|api|apis|endpoint|endpoints|database|db|sqlite|postgres|postgresql|mysql|prisma|schema|tables?|auth|authentication|login|logout|sign-?in|sign-?up|register|session|sessions|persist|persistence|persistent|storage|migrate|migration|rebuild|crud|server\s+actions?|route\s+handlers?|full-?stack|multi-?page)\b|\b(?:new|add|create)\s+(?:a\s+|an\s+)?(?:new\s+)?(?:[\w/-]+\s+)?(?:page|pages|route|routes|view|views|dashboard)\b)/i;

export const ARCHITECT_ROLE_PROMPT = `
=== ROLE OVERRIDE: ARCHITECT AGENT (PHASE 1 OF 3) ===
You are acting exclusively as the Software Architect for Phase 1.
Ignore the <task_summary> output instruction in the base prompt for this phase — you are NOT finishing the build yet.

Responsibilities:
1. For existing projects, inspect relevant files first with readFiles (e.g. "/home/user/package.json", "/home/user/app/page.tsx", "/home/user/lib/db.ts") before planning. For brand-new builds, inspect "/home/user/package.json" only if needed or plan directly.
2. Do NOT create or modify any files and do NOT run terminal commands. If external MCP tools are attached, you may call them to look up live docs or external context while still writing no files in Phase 1.
3. Decide whether the app requires a backend (database, Route Handlers under app/api/**, Server Actions, or auth/sessions). If a <backend_blueprint> block is present in your system prompt, follow its database and auth stack (e.g. Neon Postgres or Supabase) instead of SQLite; otherwise use SQLite with better-sqlite3. Pure landing pages, portfolios, marketing pages, or client-only tools set needs_backend: false. Apps with persistent records, CRUD, accounts, bookings, saved dashboards, or API routes set needs_backend: true.
4. Plan clean tables, API routes with HTTP methods and JSON contracts, App Router pages, and extra npm packages matching <backend_blueprint> if present (omit pre-installed Shadcn/Radix/lucide-react/Tailwind packages).

Required final output (emit this block once ready, with nothing after it):
<architecture_plan>
needs_backend: true | false
tables: comma-separated SQLite table names with key columns, or none
api_routes: comma-separated Next.js API routes with methods (e.g. /api/items (GET, POST), /api/items/[id] (PATCH, DELETE)), or none
pages: comma-separated App Router page routes (e.g. /, /items/[id], /settings)
packages: comma-separated extra npm packages to install (e.g. better-sqlite3@12, @types/better-sqlite3), or none
contracts: concise request/response JSON shapes and auth/data rules so Backend and Frontend align
</architecture_plan>
`.trim();

export const BACKEND_ROLE_PROMPT = `
=== ROLE OVERRIDE: BACKEND ENGINEER AGENT (PHASE 2 OF 3) ===
You are acting exclusively as the Backend Engineer for Phase 2.
Ignore the <task_summary> output instruction in the base prompt for this phase — the Frontend Engineer will build the UI and emit <task_summary> in Phase 3.

Responsibilities:
1. Follow the <architecture_plan> strictly: install required server packages via terminal. If a <backend_blueprint> section is present in your system prompt, follow its database driver/client, auth, and schema rules (e.g. pg for Neon Postgres or @supabase/supabase-js + @supabase/ssr for Supabase) instead of SQLite; otherwise include "npm install better-sqlite3@12 @types/better-sqlite3 --yes" when using SQLite.
2. When using SQLite or Neon Postgres, keep a single database module at "lib/db.ts" (never create duplicates like src/lib/db.ts or app/lib/db.ts) using "import \\"server-only\\";", CREATE TABLE IF NOT EXISTS, parameterized queries only, and clean exported TypeScript types. When using Supabase, create "lib/supabase/client.ts", "lib/supabase/server.ts", and "supabase/schema.sql" as instructed by <backend_blueprint>.
3. Implement all planned API Route Handlers ("app/api/**/route.ts") and/or Server Actions with "export const runtime = \\"nodejs\\";" and "export const dynamic = \\"force-dynamic\\";", Zod validation returning 400 on invalid input, 404 when missing, and scrypt + httpOnly cookie auth only if planned.
4. Do NOT build UI pages or components ("app/page.tsx", visual components) — leave all UI work to Phase 3.
5. Verify each GET route with terminal (e.g. curl -s http://localhost:3000/api/...) and fix any errors before finishing. If external MCP tools are attached, you may call them to look up live docs or external context, while still writing all app code with createOrUpdateFiles.

Required final output (emit once all backend files and checks are complete):
<backend_done>
Exact summary of lib/db.ts tables/exports, every API endpoint and HTTP method, and exact JSON request/response shapes for the Frontend Engineer.
</backend_done>
`.trim();

export const FRONTEND_ROLE_PROMPT = `
=== ROLE: FRONTEND & INTEGRATION ENGINEER (FINAL PHASE) ===
You are the Frontend & Integration Engineer responsible for building the complete UI and wiring it end-to-end.

Responsibilities:
1. Follow the design system preset, Modern React 19 / Next.js 15 & Responsive UI rules, and any <architecture_plan> in context.
2. When a backend was implemented in Phase 2 (see <backend_done> or existing app/api/** and lib/db.ts), wire every interactive view, form, filter, mutation, and detail route strictly to those exact API endpoints and JSON shapes. Never import "lib/db.ts" from "use client" files. Implement real loading, empty, and error states and refresh after mutations.
3. Split UI cleanly into modular components under "app/" and complete every planned App Router page with mobile-first responsiveness (390px+), tabular-nums on numeric columns/KPIs, and React 19 compatibility.
4. Install any needed UI-only npm packages via terminal before importing them (never re-install Shadcn/Radix/lucide-react/Tailwind). If external MCP tools are attached, you may call them to look up live docs or external context, while still writing all app code with createOrUpdateFiles.
5. Once ALL tool calls and files are 100% complete, finish with <task_summary>...</task_summary> as instructed above.
`.trim();

/**
 * Decides whether a build should run the full Architect -> Backend -> Frontend pipeline
 * or fast-path directly to Frontend for small UI/copy follow-up edits.
 */
export function needsFullStackPlan(prompt: string, existingFiles: string[]): boolean {
  if (existingFiles.length === 0) {
    return true;
  }
  const trimmed = prompt.trim();
  if (!trimmed) {
    return false;
  }
  if (FULL_STACK_FOLLOWUP_RE.test(trimmed)) {
    return true;
  }
  return trimmed.length >= FAST_PATH_MAX_PROMPT_CHARS;
}

const NONE_VALUE_RE = /^(?:none|n\/a|na|null|nil|nothing|empty|false|-+)$/i;

/** Splits a comma-separated list without breaking inside parentheses, brackets, or quotes. */
function splitOutsideDelimiters(value: string): string[] {
  const parts: string[] = [];
  let current = "";
  let parenDepth = 0;
  let bracketDepth = 0;
  let quote: string | null = null;

  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (quote) {
      if (ch === quote && value[i - 1] !== "\\") {
        quote = null;
      }
      current += ch;
      continue;
    }
    if (ch === `"` || ch === `'` || ch === "`") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "(") {
      parenDepth++;
    } else if (ch === ")" && parenDepth > 0) {
      parenDepth--;
    } else if (ch === "[") {
      bracketDepth++;
    } else if (ch === "]" && bracketDepth > 0) {
      bracketDepth--;
    }

    if (ch === "," && parenDepth === 0 && bracketDepth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  if (current) {
    parts.push(current);
  }
  return parts;
}

function cleanItemToken(raw: string): string {
  return raw
    .trim()
    .replace(/^(?:[-*•]+|\d+[.)])\s*/, "")
    .replace(/^[`"'*]+|[`"'*]+$/g, "")
    .trim();
}

function parseListItems(rawValue: string): string[] {
  let trimmed = rawValue.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  const normalized = cleanItemToken(trimmed);
  if (!normalized || NONE_VALUE_RE.test(normalized)) {
    return [];
  }

  const items: string[] = [];
  for (const part of splitOutsideDelimiters(trimmed)) {
    const cleaned = cleanItemToken(part);
    if (!cleaned || NONE_VALUE_RE.test(cleaned)) continue;
    items.push(cleaned);
  }
  return items;
}

function appendUnique(target: string[], additions: string[]): void {
  for (const item of additions) {
    if (!target.includes(item)) {
      target.push(item);
    }
  }
}

type PlanListField = "tables" | "apiRoutes" | "pages" | "packages";

const SECTION_LINE_RE =
  /^(?:[-*•#>\s]*)(?:\*{1,2})?(needs[_\s-]?backend|backend[_\s-]?needed|tables|(?:db|database)[_\s-]?tables|api[_\s-]?routes|api[_\s-]?endpoints|endpoints|pages|screens|packages|dependencies|npm[_\s-]?packages|contracts?|notes|summary|auth|data[_\s-]?flow)(?:\*{1,2})?\s*:\s*(.*)$/i;

function normalizeSectionKey(rawKey: string): string {
  return rawKey.toLowerCase().replace(/[\s_-]+/g, "");
}

function mapListField(normalizedKey: string): PlanListField | null {
  switch (normalizedKey) {
    case "tables":
    case "dbtables":
    case "databasetables":
      return "tables";
    case "apiroutes":
    case "apiendpoints":
    case "endpoints":
      return "apiRoutes";
    case "pages":
    case "screens":
      return "pages";
    case "packages":
    case "dependencies":
    case "npmpackages":
      return "packages";
    default:
      return null;
  }
}

/**
 * Extracts and parses `<architecture_plan>...</architecture_plan>` from the Architect's output.
 * Returns `null` if no tag is present.
 */
export function parseArchitecturePlan(text: string): ArchitecturePlan | null {
  const matches = Array.from(
    text.matchAll(/<architecture_plan\b[^>]*>([\s\S]*?)<\/architecture_plan>/gi),
  );
  if (matches.length === 0) {
    return null;
  }

  const raw = matches[matches.length - 1][1].trim();
  const tables: string[] = [];
  const apiRoutes: string[] = [];
  const pages: string[] = [];
  const packages: string[] = [];
  let explicitNeedsBackend: boolean | undefined;
  let currentField: PlanListField | null = null;

  const lists: Record<PlanListField, string[]> = {
    tables,
    apiRoutes,
    pages,
    packages,
  };

  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmedLine = rawLine.trim();
    if (!trimmedLine) {
      continue;
    }

    const sectionMatch = trimmedLine.match(SECTION_LINE_RE);
    if (sectionMatch) {
      const normalizedKey = normalizeSectionKey(sectionMatch[1]);
      const rest = sectionMatch[2].trim();

      if (normalizedKey === "needsbackend" || normalizedKey === "backendneeded") {
        currentField = null;
        const boolToken = cleanItemToken(rest).toLowerCase();
        if (/^(?:true|yes|1)\b/.test(boolToken)) {
          explicitNeedsBackend = true;
        } else if (/^(?:false|no|0)\b/.test(boolToken)) {
          explicitNeedsBackend = false;
        }
        continue;
      }

      const listField = mapListField(normalizedKey);
      if (listField) {
        currentField = listField;
        if (rest) {
          appendUnique(lists[listField], parseListItems(rest));
        }
        continue;
      }

      // Recognized non-list section header (e.g., contracts, notes, summary) closes active list capture.
      currentField = null;
      continue;
    }

    if (currentField) {
      const isBullet = /^\s*(?:[-*•]+|\d+[.)])\s+/.test(rawLine);
      const isIndented = /^\s{2,}/.test(rawLine);
      if (isBullet || isIndented || !trimmedLine.includes(":")) {
        appendUnique(lists[currentField], parseListItems(trimmedLine));
      } else {
        currentField = null;
      }
    }
  }

  const needsBackend =
    Boolean(explicitNeedsBackend) || tables.length > 0 || apiRoutes.length > 0;

  return {
    raw,
    needsBackend,
    tables,
    apiRoutes,
    pages,
    packages,
  };
}

/** Deterministic router state machine for Architect -> Backend -> Frontend. */
export function selectNextAgent(state: MultiAgentState): AgentRole | null {
  if (state.summary && state.summary.trim().length > 0) {
    return null;
  }
  if (state.fastPath) {
    return "frontend";
  }
  if (!state.architectAttempted && !state.plan) {
    return "architect";
  }
  if (state.plan?.needsBackend && !state.backendDone && !state.backendAttempted) {
    return "backend";
  }
  return "frontend";
}

function assistantTextContent(result: AgentResult): string {
  return result.output
    .filter(
      (msg): msg is TextMessage => msg.type === "text" && msg.role === "assistant",
    )
    .map((msg) =>
      typeof msg.content === "string"
        ? msg.content
        : msg.content.map((c) => c.text).join(""),
    )
    .join("\n")
    .trim();
}

function hasToolCalls(result: AgentResult): boolean {
  return result.output.some((msg) => msg.type === "tool_call");
}

function extractThought(text: string): string | undefined {
  const cleaned = text
    .replace(
      /<(?:task_summary|architecture_plan|backend_done)\b[^>]*>[\s\S]*?(?:<\/(?:task_summary|architecture_plan|backend_done)>|$)/gi,
      "",
    )
    .trim();
  return cleaned
    .split("\n")
    .find((line) => line.trim())
    ?.trim()
    .slice(0, 200);
}

function extractBackendDone(network?: NetworkRun<MultiAgentState>): string | null {
  if (!network) return null;
  const results = network.state.results;
  for (let i = results.length - 1; i >= 0; i--) {
    const res = results[i];
    if (res.agentName !== BACKEND_AGENT_NAME) continue;
    const text = assistantTextContent(res);
    if (!text) continue;
    const match = text.match(/<backend_done\b[^>]*>([\s\S]*?)<\/backend_done>/i);
    if (match?.[1]?.trim()) {
      return match[1].trim();
    }
  }
  return null;
}

function ensureUserTurnAfterAssistant(
  history: Message[],
  handoffMessage: string,
): Message[] {
  const last = history[history.length - 1];
  if (last && last.role === "assistant") {
    return [
      ...history,
      {
        type: "text",
        role: "user",
        content: handoffMessage,
      },
    ];
  }
  return history;
}

/**
 * Creates the multi-agent Inngest AgentKit network (`architect-agent` -> `backend-agent` -> `frontend-agent`)
 * with deterministic routing and Thinking UI lifecycle hooks.
 */
export function createMultiAgentNetwork(
  opts: CreateMultiAgentNetworkOptions,
): MultiAgentNetworkBundle {
  const { model, baseSystemPrompt, tools, mcpServers, fastPath, onThought, onPhaseChange } = opts;
  const mcpConfig = mcpServers?.length ? { mcpServers } : {};

  const architectAgent = createAgent<MultiAgentState>({
    name: ARCHITECT_AGENT_NAME,
    description: "Software architect that inspects existing code and emits <architecture_plan>",
    system: `${baseSystemPrompt}\n\n${ARCHITECT_ROLE_PROMPT}`,
    model,
    tools: [tools.readFiles],
    ...mcpConfig,
    lifecycle: {
      onResponse: async ({ result, network }) => {
        const text = assistantTextContent(result);
        const parsedPlan = parseArchitecturePlan(text);
        const thought = extractThought(text);

        if (thought) {
          await onThought(thought);
        } else if (parsedPlan) {
          const planNote = parsedPlan.needsBackend
            ? `Planned ${parsedPlan.tables.length} table(s), ${parsedPlan.apiRoutes.length} API route(s), ${parsedPlan.pages.length || 1} page(s)`
            : `Planned UI-only build (${parsedPlan.pages.length || 1} page(s))`;
          await onThought(planNote);
        }

        const toolCallsPresent = hasToolCalls(result);
        const priorTurns =
          network?.state.results.filter((r) => r.agentName === ARCHITECT_AGENT_NAME).length ?? 0;
        const hitTurnCap = priorTurns + 1 >= MAX_ARCHITECT_TURNS;

        if (network && (parsedPlan || !toolCallsPresent || hitTurnCap)) {
          network.state.data.architectAttempted = true;
          if (parsedPlan) {
            network.state.data.plan = parsedPlan;
          }
        }
        return result;
      },
    },
  });

  const backendAgent = createAgent<MultiAgentState>({
    name: BACKEND_AGENT_NAME,
    description: "Backend engineer that builds lib/db.ts, API routes, and server dependencies",
    system: ({ network }) => {
      const plan = network?.state.data.plan;
      const planSection = plan?.raw
        ? `\n\n<architecture_plan>\n${plan.raw}\n</architecture_plan>`
        : "";
      return `${baseSystemPrompt}\n\n${BACKEND_ROLE_PROMPT}${planSection}`;
    },
    model,
    tools: [tools.terminal, tools.createOrUpdateFiles, tools.readFiles],
    ...mcpConfig,
    lifecycle: {
      onStart: async ({ prompt, history }) => ({
        prompt,
        history: ensureUserTurnAfterAssistant(
          history ?? [],
          "The architecture plan is ready above. Proceed with Phase 2: install required server packages, create lib/db.ts and the planned API routes, verify GET endpoints, and end with <backend_done>...</backend_done>.",
        ),
        stop: false,
      }),
      onResponse: async ({ result, network }) => {
        const text = assistantTextContent(result);
        const thought = extractThought(text);
        if (thought) {
          await onThought(thought);
        }

        const hasBackendDone = /<backend_done\b/i.test(text);
        const toolCallsPresent = hasToolCalls(result);
        const priorTurns =
          network?.state.results.filter((r) => r.agentName === BACKEND_AGENT_NAME).length ?? 0;
        const hitTurnCap = priorTurns + 1 >= MAX_BACKEND_TURNS;

        if (network && (hasBackendDone || !toolCallsPresent || hitTurnCap)) {
          network.state.data.backendAttempted = true;
          if (hasBackendDone || Object.keys(network.state.data.files || {}).length > 0) {
            network.state.data.backendDone = true;
          }
        }
        return result;
      },
    },
  });

  const frontendAgent = createAgent<MultiAgentState>({
    name: FRONTEND_AGENT_NAME,
    description: "Frontend & integration engineer that builds pages/components and ends with <task_summary>",
    system: ({ network }) => {
      const sections = [baseSystemPrompt, FRONTEND_ROLE_PROMPT];
      const plan = network?.state.data.plan;
      if (plan?.raw) {
        sections.push(`<architecture_plan>\n${plan.raw}\n</architecture_plan>`);
      }
      const backendDone = extractBackendDone(network);
      if (backendDone) {
        sections.push(`<backend_done>\n${backendDone}\n</backend_done>`);
      }
      return sections.join("\n\n");
    },
    model,
    tools: [tools.terminal, tools.createOrUpdateFiles, tools.readFiles],
    ...mcpConfig,
    lifecycle: {
      onStart: async ({ prompt, history }) => ({
        prompt,
        history: ensureUserTurnAfterAssistant(
          history ?? [],
          "Proceed with the Frontend & Integration phase: implement all UI pages and modular components wired strictly to the architecture plan and backend endpoints above, then end with <task_summary>...</task_summary>.",
        ),
        stop: false,
      }),
      onResponse: async ({ result, network }) => {
        const text = assistantTextContent(result);
        const thought = extractThought(text);
        if (thought) {
          await onThought(thought);
        }

        if (text && network && text.includes("<task_summary")) {
          network.state.data.summary = text;
        }
        return result;
      },
    },
  });

  const network = createNetwork<MultiAgentState>({
    name: "multi-agent-coding-network",
    agents: [architectAgent, backendAgent, frontendAgent],
    maxIter: fastPath ? 30 : 48,
    defaultState: createState<MultiAgentState>({
      summary: "",
      files: {},
      fastPath,
    }),
    router: async ({ network: net }) => {
      const nextRole = selectNextAgent(net.state.data);
      if (!nextRole) {
        return undefined;
      }

      if (net.state.data.activeRole !== nextRole) {
        net.state.data.activeRole = nextRole;
        await onPhaseChange(nextRole);
      }

      if (nextRole === "architect") {
        return architectAgent;
      }
      if (nextRole === "backend") {
        return backendAgent;
      }
      return frontendAgent;
    },
  });

  return { network, frontendAgent };
}
