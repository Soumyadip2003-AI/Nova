import test from "node:test";
import assert from "node:assert/strict";
import * as rustCore from "../src/lib/rust-core/index.mjs";
import { loadTs } from "./helpers/load-ts.mjs";

test("Nova Rust WASM core loads synchronously and registers global bridge", () => {
  assert.match(rustCore.rustNovaCoreVersion(), /^\d+\.\d+\.\d+/);
  assert.ok(globalThis.__novaRustCore);
  assert.equal(typeof globalThis.__novaRustCore.diffLines, "function");
  assert.equal(typeof globalThis.__novaRustCore.validateMcpServerUrl, "function");
  assert.equal(typeof globalThis.__novaRustCore.redactSecrets, "function");
  assert.equal(typeof globalThis.__novaRustCore.summarizePage, "function");
});

const same = (a, b) => assert.deepEqual(structuredClone(a), structuredClone(b));

test("Rust WASM diff, env-filter, publish-helpers, attachments, and MCP match JS fallback 100%", () => {
  const diff = loadTs("src/lib/diff.ts");
  const diffJs = loadTs("src/lib/diff.ts", {}, { __novaRustCore: undefined });
  for (const [a, b] of [
    ["", ""],
    ["a\nb", "a\nb"],
    ["a\nb\nc", "a\nx\nc\nd"],
    ["line1\r\nline2", "line1\r\nline3\r\nline4"],
  ]) {
    same(diff.diffLines(a, b), diffJs.diffLines(a, b));
  }

  const envFilter = loadTs("src/lib/env-filter.ts");
  const envFilterJs = loadTs("src/lib/env-filter.ts", {}, { __novaRustCore: undefined });
  for (const p of [".env", ".env.local", "apps/web/.env.production", "src/env.ts", "env.json"]) {
    assert.equal(envFilter.isEnvFilePath(p), envFilterJs.isEnvFilePath(p), p);
  }
  const files = { ".env": "A=1", "src/index.ts": "export {}", "sub/.env.prod": "B=2" };
  same(envFilter.stripEnvFiles(files), envFilterJs.stripEnvFiles(files));

  const pub = loadTs("src/lib/publish-helpers.ts");
  const pubJs = loadTs("src/lib/publish-helpers.ts", {}, { __novaRustCore: undefined });
  assert.equal(
    pub.redactSecretTokens("err my-secret Bearer tok_123456789 ghp_abcdefghij1234567890", ["my-secret"]),
    pubJs.redactSecretTokens("err my-secret Bearer tok_123456789 ghp_abcdefghij1234567890", ["my-secret"]),
  );
  const pulled = [
    { path: "/src/app.tsx", content: "export default function App() {}" },
    { path: "../escape.ts", content: "bad" },
    { path: ".env.local", content: "SECRET=1" },
    { path: "public/img.png", content: "binary" },
    { path: "src/null.ts", content: "a\u0000b" },
  ];
  same(pub.sanitizePulledFiles(pulled), pubJs.sanitizePulledFiles(pulled));

  const att = loadTs("src/lib/attachments.ts");
  const attJs = loadTs("src/lib/attachments.ts", {}, { __novaRustCore: undefined });
  for (const [mime, name] of [
    ["", "schema.sql"],
    ["image/png", "logo.png"],
    ["", "icon.svg"],
    ["video/mp4", "clip.mp4"],
    ["application/pdf", "spec.pdf"],
    ["application/octet-stream", "app.bin"],
  ]) {
    const k = att.fileKind(mime, name);
    assert.equal(k, attJs.fileKind(mime, name));
    assert.equal(att.uploadType(k, mime, name), attJs.uploadType(k, mime, name));
  }
  for (const url of [
    "https://example.com/page",
    "http://localhost/x",
    "https://svc.internal/x",
    "https://user:pass@example.com/",
    "https://example.com:8443/",
  ]) {
    assert.equal(att.isFetchableUrl(url), attJs.isFetchableUrl(url), url);
  }

  const mcp = loadTs("src/lib/mcp-validation.ts");
  const mcpJs = loadTs("src/lib/mcp-validation.ts", {}, { __novaRustCore: undefined });
  for (const rawUrl of [
    "https://mcp.context7.com/mcp",
    "https://0x7f000001/mcp",
    "https://2130706433/mcp",
    "https://[::ffff:169.254.169.254]/mcp",
    "https://169.254.169.254/latest/meta-data",
    "http://mcp.context7.com/mcp",
  ]) {
    same(mcp.validateMcpServerUrl(rawUrl), mcpJs.validateMcpServerUrl(rawUrl));
  }
  const usedRs = new Set();
  const usedJs = new Set();
  for (const tool of ["get-docs", "get-docs", "very_long_tool_name_".repeat(5)]) {
    assert.equal(
      mcp.sanitizeMcpToolName("Context7 Docs!", tool, usedRs),
      mcpJs.sanitizeMcpToolName("Context7 Docs!", tool, usedJs),
    );
  }
});

test("Rust WASM intent detector and HTML summarizer run cleanly", () => {
  const detector = loadTs("src/lib/question-detector.ts");
  assert.equal(detector.isDefinitelyQuestion("How does authentication work?"), true);
  assert.equal(detector.isDefinitelyQuestion("Show how many tasks are open"), false);
  assert.equal(detector.isDefinitelyQuestion("Show how many tasks are open?"), true);
  assert.equal(detector.isDefinitelyQuestion("Build a landing page with pricing"), false);

  const linkReader = loadTs("src/lib/link-reader.ts");
  assert.equal(linkReader.isPrivateIp("127.0.0.1"), true);
  assert.equal(linkReader.isPrivateIp("::ffff:10.0.0.1"), true);
  assert.equal(linkReader.isPrivateIp("8.8.8.8"), false);

  const summary = linkReader.summarizePage(
    `<html><head><title>Nova &amp; Co</title><meta name="description" content="AI Builder"><style>body{color:#fff;font-family:'Satoshi',sans-serif}</style></head><body><nav><a href="/">Home</a></nav><h1>Build Fast</h1><script>secret()</script><p>Welcome</p></body></html>`,
    ["a{color:#ffffff}"],
  );
  assert.equal(summary.title, "Nova & Co");
  assert.equal(summary.description, "AI Builder");
  assert.equal(summary.colours[0], "#ffffff");
  assert.deepEqual(summary.fonts, ["Satoshi"]);
  assert.deepEqual(summary.headings, ["h1: Build Fast"]);
  assert.deepEqual(summary.nav, ["Home"]);
  assert.equal(summary.text.includes("secret"), false);
});
