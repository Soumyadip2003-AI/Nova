import assert from "node:assert/strict";
import { AgentResult, createTool, openai } from "@inngest/agent-kit";
import { z } from "zod";
import { buildSystemPrompt } from "../src/prompt";
import {
  ARCHITECT_ROLE_PROMPT,
  BACKEND_ROLE_PROMPT,
  FRONTEND_ROLE_PROMPT,
  createMultiAgentNetwork,
  needsFullStackPlan,
  parseArchitecturePlan,
  selectNextAgent,
  type AgentRole,
  type MultiAgentState,
} from "../src/inngest/multi-agent";

// 1. needsFullStackPlan tests
assert.equal(
  needsFullStackPlan("Build an invoice SaaS with Postgres and auth", []),
  true,
  "greenfield full-stack prompt requires plan",
);
assert.equal(
  needsFullStackPlan("Build a minimal portfolio site", []),
  true,
  "every greenfield build gets an architecture plan",
);
assert.equal(
  needsFullStackPlan("Change the primary button color to forest green", [
    "app/page.tsx",
    "app/layout.tsx",
  ]),
  false,
  "small UI follow-up takes fast-path",
);
assert.equal(
  needsFullStackPlan("Update hero subtitle copy and tighten card spacing", [
    "app/page.tsx",
  ]),
  false,
  "small copy/layout tweak takes fast-path",
);
assert.equal(
  needsFullStackPlan("Add a /api/comments endpoint backed by SQLite", [
    "app/page.tsx",
  ]),
  true,
  "follow-up mentioning /api/ and SQLite triggers full-stack plan",
);
assert.equal(
  needsFullStackPlan("Add user login and session auth", ["app/page.tsx"]),
  true,
  "follow-up mentioning auth triggers full-stack plan",
);
assert.equal(
  needsFullStackPlan("Add a new /settings page with saved preferences", [
    "app/page.tsx",
  ]),
  true,
  "follow-up adding a new page triggers full-stack plan",
);
assert.equal(
  needsFullStackPlan("A".repeat(240), ["app/page.tsx"]),
  true,
  "long substantial follow-up prompt triggers plan",
);

// 2. parseArchitecturePlan tests
const fullStackPlanText = `
Inspecting project structure first.
<architecture_plan>
needs_backend: true
tables: invoices, clients, line_items
api_routes: /api/invoices (GET, POST), /api/invoices/[id] (PATCH, DELETE), /api/clients
pages: /, /invoices/new, /clients
packages: better-sqlite3@12, @types/better-sqlite3, zod
</architecture_plan>
`;
const parsedFull = parseArchitecturePlan(fullStackPlanText);
assert.ok(parsedFull, "parses valid architecture_plan");
assert.equal(parsedFull.needsBackend, true);
assert.deepEqual(parsedFull.tables, ["invoices", "clients", "line_items"]);
assert.deepEqual(parsedFull.apiRoutes, [
  "/api/invoices (GET, POST)",
  "/api/invoices/[id] (PATCH, DELETE)",
  "/api/clients",
]);
assert.deepEqual(parsedFull.pages, ["/", "/invoices/new", "/clients"]);
assert.deepEqual(parsedFull.packages, [
  "better-sqlite3@12",
  "@types/better-sqlite3",
  "zod",
]);

const inferredBackendText = `
<ARCHITECTURE_PLAN>
tables:
- comments (id, body, created_at)
api_routes:
- /api/comments (GET, POST)
pages:
- /
packages: none
</ARCHITECTURE_PLAN>
`;
const parsedInferred = parseArchitecturePlan(inferredBackendText);
assert.ok(parsedInferred, "parses case-insensitive tag and bullet lists");
assert.equal(
  parsedInferred.needsBackend,
  true,
  "infers needsBackend=true when api_routes or tables are non-empty",
);
assert.deepEqual(parsedInferred.tables, ["comments (id, body, created_at)"]);
assert.deepEqual(parsedInferred.apiRoutes, ["/api/comments (GET, POST)"]);
assert.deepEqual(parsedInferred.pages, ["/"]);
assert.deepEqual(parsedInferred.packages, []);

const uiOnlyPlanText = `
<architecture_plan>
needs_backend: false
tables: none
api_routes: []
pages: /, /about
packages: none
</architecture_plan>
`;
const parsedUiOnly = parseArchitecturePlan(uiOnlyPlanText);
assert.ok(parsedUiOnly, "parses UI-only architecture_plan");
assert.equal(parsedUiOnly.needsBackend, false);
assert.deepEqual(parsedUiOnly.tables, []);
assert.deepEqual(parsedUiOnly.apiRoutes, []);
assert.deepEqual(parsedUiOnly.pages, ["/", "/about"]);
assert.deepEqual(parsedUiOnly.packages, []);

assert.equal(
  parseArchitecturePlan("No architecture tag here at all."),
  null,
  "returns null when <architecture_plan> tag is absent",
);

// 3. selectNextAgent state machine tests
// 3a. Greenfield full-stack: architect -> backend -> frontend -> null
let state: MultiAgentState = { summary: "", files: {}, fastPath: false };
assert.equal(selectNextAgent(state), "architect");
state = { ...state, architectAttempted: true, plan: parsedFull };
assert.equal(selectNextAgent(state), "backend");
state = { ...state, backendAttempted: true, backendDone: true };
assert.equal(selectNextAgent(state), "frontend");
state = { ...state, summary: "<task_summary>Done</task_summary>" };
assert.equal(selectNextAgent(state), null);

// 3b. Greenfield UI-only: architect -> frontend -> null
let uiState: MultiAgentState = { summary: "", files: {}, fastPath: false };
assert.equal(selectNextAgent(uiState), "architect");
uiState = { ...uiState, architectAttempted: true, plan: parsedUiOnly };
assert.equal(selectNextAgent(uiState), "frontend");
uiState = { ...uiState, summary: "<task_summary>UI done</task_summary>" };
assert.equal(selectNextAgent(uiState), null);

// 3c. Fast-path follow-up: fastPath=true -> straight to frontend -> null
let fastState: MultiAgentState = { summary: "", files: {}, fastPath: true };
assert.equal(selectNextAgent(fastState), "frontend");
fastState = { ...fastState, summary: "<task_summary>Color updated</task_summary>" };
assert.equal(selectNextAgent(fastState), null);

// 3d. Fallback when Architect finishes without emitting <architecture_plan>
const missingPlanState: MultiAgentState = {
  summary: "",
  files: {},
  fastPath: false,
  architectAttempted: true,
  plan: null,
};
assert.equal(
  selectNextAgent(missingPlanState),
  "frontend",
  "falls back cleanly to frontend without deadlock when plan is null",
);

// 3e. Fallback when Backend finishes without setting backendDone
const backendAttemptedOnly: MultiAgentState = {
  summary: "",
  files: {},
  fastPath: false,
  architectAttempted: true,
  plan: parsedFull,
  backendAttempted: true,
  backendDone: false,
};
assert.equal(
  selectNextAgent(backendAttemptedOnly),
  "frontend",
  "falls back cleanly to frontend when backendAttempted is true",
);

// 4. Role prompt and createMultiAgentNetwork lifecycle/router checks
assert.ok(ARCHITECT_ROLE_PROMPT.includes("<architecture_plan>"));
assert.ok(BACKEND_ROLE_PROMPT.includes("<backend_done>"));
assert.ok(FRONTEND_ROLE_PROMPT.includes("<task_summary>"));

async function verifyNetworkWiring() {
  const thoughts: string[] = [];
  const phases: AgentRole[] = [];

  const dummyTool = (name: string) =>
    createTool({
      name,
      description: `${name} test tool`,
      parameters: z.object({ arg: z.string() }),
      handler: async () => "ok",
    });

  const { network, frontendAgent } = createMultiAgentNetwork({
    model: openai({ model: "gpt-4o-mini", apiKey: "test-key" }),
    baseSystemPrompt: buildSystemPrompt({ designPreset: "saas" }),
    tools: {
      terminal: dummyTool("terminal"),
      createOrUpdateFiles: dummyTool("createOrUpdateFiles"),
      readFiles: dummyTool("readFiles"),
    },
    fastPath: false,
    onThought: async (line) => {
      thoughts.push(line);
    },
    onPhaseChange: async (role) => {
      phases.push(role);
    },
  });

  const architectAgent = network.agents.get("architect-agent");
  const backendAgent = network.agents.get("backend-agent");
  assert.ok(architectAgent, "architect-agent registered");
  assert.ok(backendAgent, "backend-agent registered");
  assert.equal(frontendAgent.name, "frontend-agent");
  assert.equal(architectAgent.tools.size, 1, "architect only gets readFiles");
  assert.ok(architectAgent.tools.has("readFiles"));
  assert.equal(backendAgent.tools.size, 3);
  assert.equal(frontendAgent.tools.size, 3);

  const router = network.router;
  assert.equal(typeof router, "function", "network uses function router");
  if (typeof router !== "function") return;

  // Simulate router + lifecycle transitions across tool turns and completion turns
  const networkRun = network as unknown as Parameters<typeof router>[0]["network"];

  const r1 = await router({
    input: "Build an app",
    network: networkRun,
    stack: [],
    callCount: 0,
  });
  assert.equal((r1 as { name?: string } | undefined)?.name, "architect-agent");
  assert.deepEqual(phases, ["architect"]);

  // Architect turn 1: tool call ONLY (must NOT mark architectAttempted!)
  await architectAgent.lifecycles?.onResponse?.({
    agent: architectAgent,
    network: networkRun,
    result: new AgentResult(
      "architect-agent",
      [
        {
          type: "tool_call",
          role: "assistant",
          stop_reason: "tool",
          tools: [{ type: "tool", id: "1", name: "readFiles", input: { arg: "package.json" } }],
        },
      ],
      [],
      new Date(),
    ),
  });
  assert.equal(network.state.data.architectAttempted, undefined);

  const r2 = await router({
    input: "Build an app",
    network: networkRun,
    stack: [],
    callCount: 1,
  });
  assert.equal((r2 as { name?: string } | undefined)?.name, "architect-agent");
  assert.deepEqual(phases, ["architect"], "phase change does not re-fire within same role");

  // Architect turn 2: final <architecture_plan>
  await architectAgent.lifecycles?.onResponse?.({
    agent: architectAgent,
    network: networkRun,
    result: new AgentResult(
      "architect-agent",
      [{ type: "text", role: "assistant", content: fullStackPlanText, stop_reason: "stop" }],
      [],
      new Date(),
    ),
  });
  assert.equal(network.state.data.architectAttempted, true);
  assert.equal(network.state.data.plan?.needsBackend, true);

  const r3 = await router({
    input: "Build an app",
    network: networkRun,
    stack: [],
    callCount: 2,
  });
  assert.equal((r3 as { name?: string } | undefined)?.name, "backend-agent");
  assert.deepEqual(phases, ["architect", "backend"]);

  // Backend turn 1: tool call ONLY (must NOT mark backendAttempted or backendDone!)
  await backendAgent.lifecycles?.onResponse?.({
    agent: backendAgent,
    network: networkRun,
    result: new AgentResult(
      "backend-agent",
      [
        { type: "text", role: "assistant", content: "Installing SQLite driver", stop_reason: "stop" },
        {
          type: "tool_call",
          role: "assistant",
          stop_reason: "tool",
          tools: [{ type: "tool", id: "2", name: "terminal", input: { arg: "npm i" } }],
        },
      ],
      [],
      new Date(),
    ),
  });
  assert.equal(network.state.data.backendAttempted, undefined);
  assert.equal(network.state.data.backendDone, undefined);

  // Backend turn 2: final <backend_done>
  await backendAgent.lifecycles?.onResponse?.({
    agent: backendAgent,
    network: networkRun,
    result: new AgentResult(
      "backend-agent",
      [
        {
          type: "text",
          role: "assistant",
          content: "<backend_done>Built /api/invoices and lib/db.ts</backend_done>",
          stop_reason: "stop",
        },
      ],
      [],
      new Date(),
    ),
  });
  assert.equal(network.state.data.backendAttempted, true);
  assert.equal(network.state.data.backendDone, true);

  const r4 = await router({
    input: "Build an app",
    network: networkRun,
    stack: [],
    callCount: 3,
  });
  assert.equal((r4 as { name?: string } | undefined)?.name, "frontend-agent");
  assert.deepEqual(phases, ["architect", "backend", "frontend"]);

  // Frontend turn: final <task_summary>
  await frontendAgent.lifecycles?.onResponse?.({
    agent: frontendAgent,
    network: networkRun,
    result: new AgentResult(
      "frontend-agent",
      [
        {
          type: "text",
          role: "assistant",
          content: "<task_summary>Built the invoice SaaS app.</task_summary>",
          stop_reason: "stop",
        },
      ],
      [],
      new Date(),
    ),
  });
  const r5 = await router({
    input: "Build an app",
    network: networkRun,
    stack: [],
    callCount: 4,
  });
  assert.equal(r5, undefined, "router terminates once summary is set");
  assert.ok(thoughts.includes("Inspecting project structure first."));
  assert.ok(thoughts.includes("Installing SQLite driver"));
}

verifyNetworkWiring()
  .then(() => {
    console.log("multi-agent self-check: ok");
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
