import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./helpers/load-ts.mjs";

const mcp = loadTs("src/lib/mcp-validation.ts");

test("MCP IP filter blocks loopback, RFC1918, cloud metadata, and private IPv6 ranges", () => {
  for (const ip of [
    "127.0.0.1",
    "10.0.0.1",
    "172.16.0.5",
    "192.168.1.10",
    "169.254.169.254",
    "0.0.0.0",
    "::1",
    "fc00::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "::ffff:169.254.169.254",
  ]) {
    assert.equal(mcp.isBlockedIpAddress(ip), true, `Expected ${ip} to be blocked`);
  }

  for (const ip of ["8.8.8.8", "1.1.1.1", "93.184.216.34", "2606:4700:4700::1111"]) {
    assert.equal(mcp.isBlockedIpAddress(ip), false, `Expected public ${ip} to be allowed`);
  }
});

test("MCP URL validation requires public HTTPS endpoints and rejects SSRF targets", () => {
  const valid = mcp.validateMcpServerUrl("https://mcp.context7.com/mcp");
  assert.equal(valid.ok, true);

  for (const bad of [
    "http://mcp.context7.com/mcp",
    "https://localhost/mcp",
    "https://127.0.0.1/mcp",
    "https://169.254.169.254/latest/meta-data",
    "https://user:pass@mcp.context7.com/mcp",
    "file:///etc/passwd",
  ]) {
    const res = mcp.validateMcpServerUrl(bad);
    assert.equal(res.ok, false, `Expected ${bad} to be rejected`);
  }
});

test("MCP auth header parser blocks hop-by-hop headers and CRLF injection", () => {
  const ok = mcp.parseAuthHeaderInput('{"Authorization":"Bearer synth_tok_123"}');
  assert.equal(ok.ok, true);
  assert.ok(mcp.collectHeaderSecrets(ok.headers).includes("Bearer synth_tok_123"));
  assert.ok(mcp.collectHeaderSecrets(ok.headers).includes("synth_tok_123"));

  for (const bad of [
    '{"Host":"evil.example"}',
    '{"Connection":"keep-alive"}',
    '{"X-Test":"ok\\r\\nX-Injected: bad"}',
  ]) {
    const res = mcp.parseAuthHeaderInput(bad);
    assert.equal(res.ok, false, `Expected ${bad} to be rejected`);
  }
});

test("MCP tool output truncation enforces MAX_MCP_TOOL_OUTPUT_CHARS", () => {
  const huge = "a".repeat(mcp.MAX_MCP_TOOL_OUTPUT_CHARS + 5000);
  const truncated = mcp.truncateMcpOutput(huge);
  assert.ok(truncated.length <= mcp.MAX_MCP_TOOL_OUTPUT_CHARS + 200);
  assert.match(truncated, /truncated/i);
});
