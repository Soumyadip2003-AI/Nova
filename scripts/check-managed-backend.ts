import assert from "node:assert/strict";
import {
    getBackendBlueprint,
    validatePostgresUrl,
    validateSupabaseUrl,
} from "../src/lib/backend-blueprints";
import { buildSystemPrompt } from "../src/prompt";

// 1. validateSupabaseUrl: valid URLs (with and without trailing slash)
const validNoSlash = validateSupabaseUrl("https://abcdefgh1234.supabase.co");
assert.equal(validNoSlash.ok, true);
if (validNoSlash.ok) {
    assert.equal(validNoSlash.url, "https://abcdefgh1234.supabase.co");
    assert.equal(validNoSlash.ref, "abcdefgh1234");
}

const validWithSlash = validateSupabaseUrl("  https://abcdefgh1234.supabase.co/  ");
assert.equal(validWithSlash.ok, true);
if (validWithSlash.ok) {
    assert.equal(validWithSlash.url, "https://abcdefgh1234.supabase.co");
    assert.equal(validWithSlash.ref, "abcdefgh1234");
}

// 2. validateSupabaseUrl: SSRF, protocol, domain spoofing, path/query/hash/creds/port rejections
const invalidSupabaseUrls = [
    "",
    "http://abcdefgh.supabase.co",
    "https://localhost/foo",
    "https://127.0.0.1",
    "https://[::1]",
    "https://169.254.169.254",
    "https://evil.supabase.co.attacker.com",
    "https://sub.abcdefgh.supabase.co",
    "https://abcdefgh.supabase.co/path?x=1",
    "https://abcdefgh.supabase.co/rest/v1",
    "https://abcdefgh.supabase.co?x=1",
    "https://abcdefgh.supabase.co?",
    "https://abcdefgh.supabase.co#frag",
    "https://user:pass@abcdefgh.supabase.co",
    "https://abcdefgh.supabase.co:8443",
    "https://abc.supabase.co",
    "https://-abcdefgh.supabase.co",
    "https://abcdefgh-.supabase.co",
];

for (const candidate of invalidSupabaseUrls) {
    const res = validateSupabaseUrl(candidate);
    assert.equal(
        res.ok,
        false,
        `Expected invalid Supabase URL to be rejected: "${candidate}"`,
    );
}

// 3. validatePostgresUrl: valid Neon/Supabase URLs and SSRF rejections
const validPgUrls = [
    "postgresql://user:pass@ep-cool.us-east-2.aws.neon.tech/neondb?sslmode=require",
    "postgres://postgres:pw@db.abcdefgh1234.supabase.co:5432/postgres",
    "postgresql://user:pass@172.32.0.1:5432/appdb",
];

for (const candidate of validPgUrls) {
    const res = validatePostgresUrl(candidate);
    assert.equal(res.ok, true, `Expected valid Postgres URL to pass: "${candidate}"`);
}

const invalidPgUrls = [
    "",
    "http://example.com",
    "postgresql:///neondb",
    "postgresql://user:pass@localhost:5432/db",
    "postgresql://user:pass@app.localhost:5432/db",
    "postgresql://user:pass@127.0.0.1/db",
    "postgresql://user:pass@127.0.1.1/db",
    "postgresql://user:pass@0.0.0.0/db",
    "postgresql://user:pass@[::1]:5432/db",
    "postgresql://user:pass@[::ffff:127.0.0.1]:5432/db",
    "postgresql://user:pass@[fe80::1]:5432/db",
    "postgresql://user:pass@[fc00::1]:5432/db",
    "postgresql://user:pass@169.254.169.254/db",
    "postgresql://user:pass@10.0.0.5/db",
    "postgresql://user:pass@192.168.1.10/db",
    "postgresql://user:pass@172.16.0.1/db",
    "postgresql://user:pass@172.31.255.254/db",
    "postgresql://user:pass@db.internal:5432/db",
    "postgresql://user:pass@localhost./db",
    "postgresql://user:pass@169.254.169.254./db",
    "postgresql://user:pass@127.1/db",
    "postgresql://user:pass@0177.0.0.1/db",
    "postgresql://user:pass@0x7f000001/db",
    "postgresql://user:pass@2130706433/db",
    "postgresql://user:pass@127%2e0%2e0%2e1/db",
    "postgresql://user:pass@postgres/db",
];

for (const candidate of invalidPgUrls) {
    const res = validatePostgresUrl(candidate);
    assert.equal(
        res.ok,
        false,
        `Expected invalid/SSRF Postgres URL to be rejected: "${candidate}"`,
    );
}

// 4. getBackendBlueprint checks
assert.equal(getBackendBlueprint("SQLITE", false), "");

const sqliteAuth = getBackendBlueprint("SQLITE", true);
assert.ok(sqliteAuth.includes("<backend_blueprint"));
assert.ok(sqliteAuth.includes("AUTH_SECRET"));
assert.ok(sqliteAuth.includes("bcryptjs"));
assert.ok(sqliteAuth.includes("SameSite=Lax"));
assert.ok(sqliteAuth.includes("/login"));
assert.ok(sqliteAuth.includes("/signup"));
assert.ok(/never hardcode a fallback/i.test(sqliteAuth));

const neonNoAuth = getBackendBlueprint("NEON_POSTGRES", false);
assert.ok(neonNoAuth.includes("DATABASE_URL"));
assert.ok(neonNoAuth.includes("npm install pg @types/pg --yes"));
assert.ok(neonNoAuth.includes("rejectUnauthorized: false"));
assert.ok(neonNoAuth.includes("$1"));
assert.equal(neonNoAuth.includes("AUTH_SECRET"), false);

const neonAuth = getBackendBlueprint("NEON_POSTGRES", true);
assert.ok(neonAuth.includes("<backend_blueprint"));
assert.ok(neonAuth.includes("DATABASE_URL"));
assert.ok(neonAuth.includes("AUTH_SECRET"));
assert.ok(neonAuth.includes("bcryptjs"));
assert.ok(neonAuth.includes("$1"));
assert.ok(neonAuth.includes("HttpOnly"));
assert.ok(neonAuth.includes("SameSite=Lax"));
assert.ok(/never hardcode a fallback/i.test(neonAuth));

const supabaseAuth = getBackendBlueprint("SUPABASE", true);
assert.ok(supabaseAuth.includes("<backend_blueprint"));
assert.ok(supabaseAuth.includes("NEXT_PUBLIC_SUPABASE_URL"));
assert.ok(supabaseAuth.includes("NEXT_PUBLIC_SUPABASE_ANON_KEY"));
assert.ok(supabaseAuth.includes("SUPABASE_SERVICE_ROLE_KEY"));
assert.ok(supabaseAuth.includes("@supabase/supabase-js"));
assert.ok(supabaseAuth.includes("@supabase/ssr"));
assert.ok(supabaseAuth.includes("ENABLE ROW LEVEL SECURITY"));
assert.ok(supabaseAuth.includes("/login"));
assert.ok(supabaseAuth.includes("/signup"));

// 5. buildSystemPrompt cleanly embeds both <design_system> and <backend_blueprint>
const combinedPrompt = buildSystemPrompt({
    designPreset: "saas",
    backendBlueprint: neonAuth,
});
assert.ok(combinedPrompt.includes('<design_system preset="saas"'));
assert.ok(combinedPrompt.includes("<backend_blueprint"));
assert.ok(
    combinedPrompt.indexOf("<backend_blueprint") > combinedPrompt.indexOf("<design_system"),
    "<backend_blueprint> is placed after <design_system>",
);

console.log("managed-backend self-check: ok");
