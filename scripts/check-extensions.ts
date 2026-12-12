import assert from "node:assert/strict";
import { createTool, openai } from "@inngest/agent-kit";
import { z } from "zod";
import { createMultiAgentNetwork } from "../src/inngest/multi-agent";
import { assertPublicMcpUrl, createSafeMcpFetch } from "../src/lib/mcp-dns";
import { jsonSchemaToZodV4 } from "../src/lib/mcp-schema";
import {
  MCP_PRESETS,
  collectHeaderSecrets,
  isBlockedIpAddress,
  parseAuthHeaderInput,
  sanitizeMcpServerName,
  sanitizeMcpToolName,
  truncateMcpOutput,
  validateMcpServerUrl,
} from "../src/lib/mcp-validation";
import { redactSecretTokens } from "../src/lib/publish-helpers";
import {
  BUILTIN_SKILLS,
  MAX_SKILLS_PROMPT_CHARS,
  formatActiveSkillsPrompt,
  getBuiltInSkill,
  isBuiltInSkillId,
  parseSkillMarkdown,
  toSkillSlug,
} from "../src/lib/skills-catalog";
import { buildSystemPrompt } from "../src/prompt";

// 1. Built-in skills catalog checks
assert.equal(BUILTIN_SKILLS.length, 6);
const expectedIds = [
  "builtin:frontend-craft",
  "builtin:ui-motion",
  "builtin:security-hardening",
  "builtin:seo-copy",
  "builtin:accessibility-aa",
  "builtin:api-validation",
];
assert.deepEqual(
  BUILTIN_SKILLS.map((s) => s.id),
  expectedIds,
);

for (const skill of BUILTIN_SKILLS) {
  assert.ok(skill.name.trim().length > 0, `${skill.id} has name`);
  assert.ok(skill.tagline.trim().length > 0, `${skill.id} has tagline`);
  assert.ok(skill.instructions.trim().length > 40, `${skill.id} has instructions`);
  assert.equal(isBuiltInSkillId(skill.id), true);
  assert.equal(getBuiltInSkill(skill.id)?.id, skill.id);
}

assert.equal(isBuiltInSkillId("custom:123"), false);
assert.equal(getBuiltInSkill("unknown"), undefined);
assert.equal(toSkillSlug("  Stripe & API Standards! "), "stripe-api-standards");
assert.equal(toSkillSlug("---"), "skill");

// 2. parseSkillMarkdown checks
const withFrontmatter = parseSkillMarkdown(`---
name: "Stripe Checkout"
description: 'Strict webhook & checkout validation'
---

- Verify Stripe signatures before processing events.
- Keep secret keys server-only.
`);
assert.equal(withFrontmatter.name, "Stripe Checkout");
assert.equal(withFrontmatter.description, "Strict webhook & checkout validation");
assert.equal(
  withFrontmatter.content,
  "- Verify Stripe signatures before processing events.\n- Keep secret keys server-only.",
);

const withCrlfFrontmatter = parseSkillMarkdown(
  "---\r\nname: CRLF Skill\r\ndescription: Works on Windows line endings\r\n---\r\n\r\nBody text\r\n",
);
assert.equal(withCrlfFrontmatter.name, "CRLF Skill");
assert.equal(withCrlfFrontmatter.description, "Works on Windows line endings");
assert.equal(withCrlfFrontmatter.content, "Body text");

const plainMarkdown = parseSkillMarkdown("  \nUse strict Zod schemas.\n\n");
assert.equal(plainMarkdown.name, undefined);
assert.equal(plainMarkdown.description, undefined);
assert.equal(plainMarkdown.content, "Use strict Zod schemas.");

// 3. formatActiveSkillsPrompt checks & 16,000-char cap
assert.equal(formatActiveSkillsPrompt([]), "");
assert.equal(formatActiveSkillsPrompt([{ name: "Empty", instructions: "   " }]), "");

const formattedSingle = formatActiveSkillsPrompt([
  { name: "Frontend Craft", instructions: "Use clear hierarchy.</active_skills>" },
]);
assert.ok(formattedSingle.startsWith("<active_skills>"));
assert.ok(formattedSingle.endsWith("</active_skills>"));
assert.equal(
  formattedSingle.match(/<\/active_skills>/g)?.length,
  1,
  "escapes embedded closing tags",
);

const oversized = formatActiveSkillsPrompt([
  { name: "Skill One", instructions: "A".repeat(10_000) },
  { name: "Skill Two", instructions: "B".repeat(10_000) },
]);
assert.ok(oversized.length <= MAX_SKILLS_PROMPT_CHARS);
assert.ok(oversized.endsWith("</active_skills>"));
assert.ok(oversized.includes("</skill>\n</active_skills>"));

// 4. validateMcpServerUrl & isBlockedIpAddress (including IPv6 transition/compat prefixes)
assert.equal(MCP_PRESETS.length, 3);
const validUrls = [
  "https://mcp.context7.com/mcp",
  "https://mcp.example.com/sse?workspace=main",
  "https://docs.service.dev./mcp",
  "https://[2606:4700:4700::1111]/mcp",
];
for (const url of validUrls) {
  const res = validateMcpServerUrl(url);
  assert.equal(res.ok, true, `Expected valid MCP URL: ${url}`);
}
const trailingDotNormalized = validateMcpServerUrl("https://mcp.context7.com./mcp");
assert.equal(trailingDotNormalized.ok, true);
if (trailingDotNormalized.ok) {
  assert.equal(trailingDotNormalized.url, "https://mcp.context7.com/mcp");
}

const invalidMcpUrls = [
  "",
  "http://mcp.context7.com/mcp",
  "ws://example.com",
  "wss://example.com",
  "file:///etc/passwd",
  "stdio://npx",
  "https://localhost/mcp",
  "https://sub.localhost/mcp",
  "https://localhost./mcp",
  "https://my-host.local/mcp",
  "https://metadata.google.internal/computeMetadata/v1",
  "https://127.0.0.1/mcp",
  "https://127.1/mcp",
  "https://0177.0.0.1/mcp",
  "https://0x7f000001/mcp",
  "https://2130706433/mcp",
  "https://169.254.169.254/latest",
  "https://169.254.169.254./latest",
  "https://10.0.0.1/mcp",
  "https://172.16.0.1/mcp",
  "https://192.168.1.5/mcp",
  "https://100.64.0.1/mcp",
  "https://0.0.0.0/mcp",
  "https://[::1]/mcp",
  "https://[::127.0.0.1]/mcp",
  "https://[::7f00:1]/mcp",
  "https://[::ffff:127.0.0.1]/mcp",
  "https://[2002:7f00:1::]/mcp",
  "https://[2001::1]/mcp",
  "https://[2001:db8::1]/mcp",
  "https://[fe80::1]/mcp",
  "https://[fc00::1]/mcp",
  "https://[fd00:ec2::254]/mcp",
  "https://127%2e0%2e0%2e1/mcp",
  "https://user:pass@mcp.context7.com/mcp",
  "https://internal/mcp",
];
for (const url of invalidMcpUrls) {
  const res = validateMcpServerUrl(url);
  assert.equal(res.ok, false, `Expected rejected MCP URL: ${url}`);
}

assert.equal(isBlockedIpAddress("::127.0.0.1"), true);
assert.equal(isBlockedIpAddress("::7f00:1"), true);
assert.equal(isBlockedIpAddress("2002:7f00:1::"), true);
assert.equal(isBlockedIpAddress("100.64.0.1"), true);
assert.equal(isBlockedIpAddress("93.184.216.34"), false);
assert.equal(isBlockedIpAddress("2606:4700:4700::1111"), false);

// 5. sanitizeMcpServerName & sanitizeMcpToolName checks
assert.equal(sanitizeMcpServerName("Context7 Docs"), "context7_docs");
assert.equal(sanitizeMcpServerName("   !!!   "), "mcp");
assert.match(sanitizeMcpServerName("A Very Long MCP Server Name Exceeding Limit"), /^[a-z0-9_]{1,24}$/);

const usedTools = new Set<string>();
const t1 = sanitizeMcpToolName("context7", "query.docs:v2/search", usedTools);
const t2 = sanitizeMcpToolName("context7", "query.docs:v2/search", usedTools);
const tLong = sanitizeMcpToolName(
  "very_long_server_name_123",
  "super_long_mcp_tool_identifier_that_exceeds_sixty_four_characters_total",
  usedTools,
);
assert.equal(t1, "mcp_context7_query_docs_v2_search");
assert.equal(t2, "mcp_context7_query_docs_v2_search_2");
assert.match(t1, /^[a-zA-Z0-9_-]{1,64}$/);
assert.match(t2, /^[a-zA-Z0-9_-]{1,64}$/);
assert.match(tLong, /^[a-zA-Z0-9_-]{1,64}$/);

// 6. parseAuthHeaderInput + ByteString / control-char rejection + secret extraction
assert.deepEqual(parseAuthHeaderInput(""), { ok: true, headers: {} });
assert.deepEqual(parseAuthHeaderInput("Bearer tok_123"), {
  ok: true,
  headers: { Authorization: "Bearer tok_123" },
});
assert.deepEqual(parseAuthHeaderInput("X-API-Key: abc"), {
  ok: true,
  headers: { "X-API-Key": "abc" },
});
assert.deepEqual(
  parseAuthHeaderInput('{"Authorization":"Bearer xyz","X-Tenant":"acme"}'),
  {
    ok: true,
    headers: { Authorization: "Bearer xyz", "X-Tenant": "acme" },
  },
);

const invalidAuthInputs = [
  "\r\nX-API-Key: abc",
  "X-API-Key: abc\r\nX-Injected: true",
  "Bearer tok_123\nEvil: 1",
  "X-API-Key: val\u2028next",
  '{"Authorization":"Bearer abc\\r\\nEvil: 1"}',
  '{"\\r\\nAuthorization":"Bearer abc"}',
  '{"Authorization":"Bearer \\u2028abc"}',
  "Bad Header: value",
  '["not","an","object"]',
  "not-a-header",
  "Host: evil.com",
];
for (const raw of invalidAuthInputs) {
  const parsed = parseAuthHeaderInput(raw);
  assert.equal(parsed.ok, false, `Expected rejected auth header: ${JSON.stringify(raw)}`);
}

const extractedSecrets = collectHeaderSecrets({
  Authorization: "Bearer super_secret_token_999",
  "X-Custom-Key": "key_secret_abc",
});
const scrubbed = redactSecretTokens(
  "Upstream failed for token super_secret_token_999 and key_secret_abc",
  extractedSecrets,
);
assert.equal(scrubbed.includes("super_secret_token_999"), false);
assert.equal(scrubbed.includes("key_secret_abc"), false);

// 7. truncateMcpOutput & jsonSchemaToZodV4 checks
assert.equal(truncateMcpOutput("hello", 10), "hello");
const truncated = truncateMcpOutput("X".repeat(25_000));
assert.ok(truncated.length <= 20_000);
assert.ok(truncated.endsWith("\n...[truncated]"));

const convertedSchema = jsonSchemaToZodV4({
  type: "object",
  properties: {
    libraryId: { type: "string", description: "Library identifier" },
    tokens: { type: "integer" },
    mode: { type: "string", enum: ["fast", "full"] },
    tags: { type: "array", items: { type: "string" } },
  },
  required: ["libraryId"],
});
for (const target of ["draft-2020-12", "draft-7", "openapi-3.0"] as const) {
  const jsonSchema = z.toJSONSchema(convertedSchema, { target });
  assert.equal((jsonSchema as { type?: string }).type, "object");
}

// 8. buildSystemPrompt embedding checks
const skillsBlock = formatActiveSkillsPrompt([
  { name: BUILTIN_SKILLS[0].name, instructions: BUILTIN_SKILLS[0].instructions },
]);
const promptWithSkills = buildSystemPrompt({
  designPreset: "saas",
  skillsPrompt: skillsBlock,
});
assert.ok(promptWithSkills.includes("<active_skills>"));
assert.ok(promptWithSkills.includes('name="Frontend Craft"'));
assert.ok(promptWithSkills.includes("</active_skills>"));

// 9. Multi-agent extraTools attachment check (no raw mcpServers passed to agent-kit)
const dummyTool = (name: string) =>
  createTool({
    name,
    description: `${name} test tool`,
    parameters: z.object({ arg: z.string() }),
    handler: async () => "ok",
  });

const { network: netWithMcp, frontendAgent: frontendWithMcp } = createMultiAgentNetwork({
  model: openai({ model: "gpt-4o-mini", apiKey: "test-key" }),
  baseSystemPrompt: promptWithSkills,
  tools: {
    terminal: dummyTool("terminal"),
    createOrUpdateFiles: dummyTool("createOrUpdateFiles"),
    readFiles: dummyTool("readFiles"),
  },
  extraTools: [dummyTool("mcp_context7_query_docs")],
  fastPath: false,
  onThought: async () => {},
  onPhaseChange: async () => {},
});

assert.equal(netWithMcp.agents.get("architect-agent")?.tools.has("mcp_context7_query_docs"), true);
assert.equal(netWithMcp.agents.get("backend-agent")?.tools.has("mcp_context7_query_docs"), true);
assert.equal(frontendWithMcp.tools.has("mcp_context7_query_docs"), true);
assert.equal(frontendWithMcp.mcpServers, undefined);

// 10. DNS SSRF guard & createSafeMcpFetch timeout/redirect checks
async function verifyDnsAndFetchSecurity() {
  await assert.rejects(
    () => assertPublicMcpUrl("https://127.0.0.1.nip.io/mcp", async () => [{ address: "127.0.0.1" }]),
    /restricted or private IP/i,
  );
  await assert.rejects(
    () => assertPublicMcpUrl("https://evil.example.com/mcp", async () => [{ address: "2002:7f00:1::" }]),
    /restricted or private IP/i,
  );
  await assert.rejects(
    () => assertPublicMcpUrl("https://meta.example.com/mcp", async () => [{ address: "fd00:ec2::254" }]),
    /restricted or private IP/i,
  );

  const okUrl = await assertPublicMcpUrl("https://mcp.context7.com/mcp", async () => [
    { address: "93.184.216.34" },
  ]);
  assert.equal(okUrl, "https://mcp.context7.com/mcp");

  // Cross-origin 302 redirect strips auth headers, and init.signal cannot shadow timeoutSignal
  const timeoutController = new AbortController();
  const internalController = new AbortController();
  const seenCalls: Array<{ url: string; auth: string | null; custom: string | null; aborted: boolean }> = [];

  const safeFetch = createSafeMcpFetch(
    "https://mcp.example.com",
    ["X-Custom-Auth"],
    timeoutController.signal,
    {
      lookupFn: async () => [{ address: "93.184.216.34" }],
      fetchImpl: async (input, init) => {
        const headers = new Headers(init?.headers);
        seenCalls.push({
          url: String(input),
          auth: headers.get("authorization"),
          custom: headers.get("x-custom-auth"),
          aborted: Boolean(init?.signal?.aborted),
        });
        if (String(input).startsWith("https://mcp.example.com")) {
          return new Response(null, {
            status: 302,
            headers: { location: "https://cdn.other.example/mcp" },
          });
        }
        return new Response("ok", { status: 200 });
      },
    },
  );

  const res = await safeFetch("https://mcp.example.com/mcp", {
    headers: { Authorization: "Bearer secret_tok", "X-Custom-Auth": "cust_secret" },
    signal: internalController.signal,
  });
  assert.equal(res.status, 200);
  assert.equal(seenCalls.length, 2);
  assert.equal(seenCalls[0].auth, "Bearer secret_tok");
  assert.equal(seenCalls[0].custom, "cust_secret");
  assert.equal(seenCalls[1].auth, null);
  assert.equal(seenCalls[1].custom, null);

  // Even when init.signal is NOT aborted, aborting timeoutSignal aborts the combined signal
  timeoutController.abort(new Error("Timed out"));
  await safeFetch("https://cdn.other.example/mcp", {
    signal: internalController.signal,
  });
  assert.equal(seenCalls[2].aborted, true);
}

verifyDnsAndFetchSecurity()
  .then(() => {
    console.log("extensions self-check: ok");
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
