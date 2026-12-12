import assert from "node:assert/strict";
import { createTool, openai } from "@inngest/agent-kit";
import { z } from "zod";
import { createMultiAgentNetwork } from "../src/inngest/multi-agent";
import {
  MCP_PRESETS,
  parseAuthHeaderInput,
  sanitizeMcpServerName,
  validateMcpServerUrl,
} from "../src/lib/mcp-validation";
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

// 4. validateMcpServerUrl valid + SSRF rejections
assert.equal(MCP_PRESETS.length, 3);
const validUrls = [
  "https://mcp.context7.com/mcp",
  "https://mcp.example.com/sse?workspace=main",
  "https://docs.service.dev./mcp",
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
  "https://[::ffff:127.0.0.1]/mcp",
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

// 5. sanitizeMcpServerName checks
assert.equal(sanitizeMcpServerName("Context7 Docs"), "context7_docs");
assert.equal(sanitizeMcpServerName("   !!!   "), "mcp");
assert.match(sanitizeMcpServerName("A Very Long MCP Server Name Exceeding Limit"), /^[a-z0-9_]{1,24}$/);

// 6. parseAuthHeaderInput checks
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
  "X-API-Key: abc\r\nX-Injected: true",
  "Bearer tok_123\nEvil: 1",
  '{"Authorization":"Bearer abc\\r\\nEvil: 1"}',
  "Bad Header: value",
  '["not","an","object"]',
  "not-a-header",
  "Host: evil.com",
];
for (const raw of invalidAuthInputs) {
  const parsed = parseAuthHeaderInput(raw);
  assert.equal(parsed.ok, false, `Expected rejected auth header: ${JSON.stringify(raw)}`);
}

// 7. buildSystemPrompt embedding checks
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

// 8. Multi-agent MCP server attachment check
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
  mcpServers: [
    {
      name: "context7_docs",
      transport: { type: "streamable-http", url: "https://mcp.context7.com/mcp" },
    },
  ],
  fastPath: false,
  onThought: async () => {},
  onPhaseChange: async () => {},
});

assert.equal(netWithMcp.agents.get("architect-agent")?.mcpServers?.length, 1);
assert.equal(netWithMcp.agents.get("backend-agent")?.mcpServers?.length, 1);
assert.equal(frontendWithMcp.mcpServers?.length, 1);

console.log("extensions self-check: ok");
