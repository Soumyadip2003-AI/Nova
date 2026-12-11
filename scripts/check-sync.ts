import assert from "node:assert/strict";
import {
  CUSTOM_DOMAIN_REGEX,
  MAX_PULLED_FILES,
  MAX_PULLED_FILE_BYTES,
  redactSecretTokens,
  sanitizePulledFiles,
} from "../src/lib/publish-helpers";

// 1. sanitizePulledFiles strips dangerous/ignored/binary/oversized files and preserves valid sources
const validEntries = [
  { path: "/src/app/page.tsx", content: "export default function Page() { return <main />; }" },
  { path: "src/lib/utils.ts", content: "export const ok = true;" },
  { path: "package.json", content: '{"name":"app"}' },
  { path: "README.md", content: "# Hello" },
  { path: "package-lock.json", content: '{"lockfileVersion":3}' },
];

const blockedEntries = [
  { path: ".env", content: "SECRET=1" },
  { path: ".env.local", content: "SECRET=2" },
  { path: ".env.production", content: "SECRET=3" },
  { path: "apps/web/.env.local", content: "SECRET=4" },
  { path: ".git/config", content: "[core]" },
  { path: "node_modules/a.js", content: "module.exports = 1;" },
  { path: "packages/ui/node_modules/b.js", content: "module.exports = 2;" },
  { path: ".next/cache.js", content: "console.log(1);" },
  { path: "dist/index.js", content: "console.log(2);" },
  { path: ".turbo/state.json", content: "{}" },
  { path: "public/logo.png", content: "pngbytes" },
  { path: "public/HERO.JPG", content: "jpgbytes" },
  { path: "assets/font.woff2", content: "font" },
  { path: "native/mod.wasm", content: "wasm" },
  { path: "prisma/data.db", content: "sqlite" },
  { path: "prisma/dev.sqlite", content: "sqlite" },
  { path: "prisma/prod.sqlite3", content: "sqlite" },
  { path: "../etc/passwd", content: "root:x:0:0" },
  { path: "src/../../secret.txt", content: "oops" },
  { path: "src/bad\\slash.ts", content: "oops" },
  { path: "src/binary-null.txt", content: "abc\u0000def" },
  { path: "src/huge.ts", content: "a".repeat(MAX_PULLED_FILE_BYTES + 1) },
  { path: "package-lock.json", content: "b".repeat(MAX_PULLED_FILE_BYTES + 1) },
];

const sanitized = sanitizePulledFiles([...validEntries, ...blockedEntries]);
assert.equal(sanitized.skipped, blockedEntries.length);
assert.deepEqual(Object.keys(sanitized.files).sort(), [
  "README.md",
  "package-lock.json",
  "package.json",
  "src/app/page.tsx",
  "src/lib/utils.ts",
]);
assert.equal(
  sanitized.files["src/app/page.tsx"],
  "export default function Page() { return <main />; }",
);
assert.equal(sanitized.files["package-lock.json"], '{"lockfileVersion":3}');

// 2. sanitizePulledFiles caps total files at 200
const manyValid = Array.from({ length: 215 }, (_, idx) => ({
  path: `src/file-${idx}.ts`,
  content: `export const n = ${idx};`,
}));
const capped = sanitizePulledFiles(manyValid);
assert.equal(Object.keys(capped.files).length, MAX_PULLED_FILES);
assert.equal(capped.skipped, 15);

// 3. CUSTOM_DOMAIN_REGEX accepts valid hostnames and rejects protocols, locals, IPs, paths, bad hyphens
const validDomains = [
  "app.example.com",
  "my-site.co.uk",
  "nova.dev",
  "sub.domain-1.example.org",
];
for (const domain of validDomains) {
  assert.equal(
    CUSTOM_DOMAIN_REGEX.test(domain),
    true,
    `Expected valid domain accepted: "${domain}"`,
  );
}

const invalidDomains = [
  "https://example.com",
  "http://app.example.com",
  "localhost",
  "app.localhost",
  "dev.local",
  "127.0.0.1",
  "192.168.0.1",
  "foo/bar",
  "example.com/path",
  "example.com:3000",
  "-bad.com",
  "bad-.com",
  "singlelabel",
  "EXAMPLE.COM",
  "a..b.com",
  ".example.com",
  "example.com.",
];
for (const domain of invalidDomains) {
  assert.equal(
    CUSTOM_DOMAIN_REGEX.test(domain),
    false,
    `Expected invalid domain rejected: "${domain}"`,
  );
}

// 4. redactSecretTokens scrubs explicit secrets, GitHub PATs/OAuth tokens, and Bearer headers
const explicitToken = "vcp_live_secret_token_987654";
const redactedExplicit = redactSecretTokens(
  `Vercel failed using token ${explicitToken} on project`,
  [explicitToken],
);
assert.equal(redactedExplicit.includes(explicitToken), false);
assert.ok(redactedExplicit.includes("[redacted]"));

const redactedPatterns = redactSecretTokens(
  "Headers: Authorization: Bearer supersecret123; tokens: ghp_abc123XYZ github_pat_11AA_bbCC gho_oauth999",
);
assert.equal(redactedPatterns.includes("supersecret123"), false);
assert.equal(redactedPatterns.includes("ghp_abc123XYZ"), false);
assert.equal(redactedPatterns.includes("github_pat_11AA_bbCC"), false);
assert.equal(redactedPatterns.includes("gho_oauth999"), false);
assert.equal((redactedPatterns.match(/\[redacted\]/g) ?? []).length, 4);

console.log("sync self-check: ok");
