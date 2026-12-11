export type BackendModeValue = "SQLITE" | "NEON_POSTGRES" | "SUPABASE";

const SUPABASE_HOSTNAME_RE = /^([a-z0-9-]{6,63})\.supabase\.co$/;
const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function isPrivateOrMetadataHost(rawHostname: string): boolean {
    const host = rawHostname
        .replace(/^\[|\]$/g, "")
        .trim()
        .replace(/\.+$/, "")
        .toLowerCase();
    if (!host) return true;

    if (
        host === "localhost" ||
        host.endsWith(".localhost") ||
        host.endsWith(".local") ||
        host.endsWith(".internal") ||
        host.endsWith(".arpa")
    ) {
        return true;
    }

    const ipv4Match = host.match(IPV4_RE);
    if (ipv4Match) {
        const octets = ipv4Match.slice(1).map(Number);
        if (octets.some((o) => Number.isNaN(o) || o < 0 || o > 255)) {
            return true;
        }
        const [a, b] = octets;
        if (a === 0) return true; // 0.0.0.0/8
        if (a === 10) return true; // 10.0.0.0/8
        if (a === 127) return true; // 127.0.0.0/8
        if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
        if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
        if (a === 192 && b === 168) return true; // 192.168.0.0/16
        return false;
    }

    // Reject loopback, unspecified, IPv4-mapped, unique-local (fc00::/7), and link-local (fe80::/10) IPv6
    if (host.includes(":")) {
        if (
            host === "::1" ||
            host === "::" ||
            host.startsWith("::ffff:") ||
            /^fe[89ab][0-9a-f]:/i.test(host) ||
            /^f[cd][0-9a-f]{2}:/i.test(host)
        ) {
            return true;
        }
        return false;
    }

    // Reject bare single-label or numeric hosts with no dots (e.g. internal service names like "db" or numeric aliases)
    if (!host.includes(".") || /^\d+$/.test(host)) {
        return true;
    }

    return false;
}

/**
 * Strictly validates a Supabase project URL against SSRF and phishing domains.
 * Accepts only `https://<project-ref>.supabase.co` with no credentials, port, path, query, or hash.
 */
export function validateSupabaseUrl(
    raw: string,
): { ok: true; url: string; ref: string } | { ok: false; error: string } {
    const trimmed = raw.trim();
    if (!trimmed) {
        return { ok: false, error: "Supabase Project URL is required." };
    }
    if (trimmed.includes("?") || trimmed.includes("#")) {
        return {
            ok: false,
            error: "Supabase URL must not include query parameters or hash fragments.",
        };
    }

    let parsed: URL;
    try {
        parsed = new URL(trimmed);
    } catch {
        return {
            ok: false,
            error: "Enter a valid Supabase URL (e.g. https://abcdefgh1234.supabase.co).",
        };
    }

    if (parsed.protocol !== "https:") {
        return { ok: false, error: "Supabase URL must use https://." };
    }
    if (parsed.username || parsed.password) {
        return { ok: false, error: "Supabase URL must not contain embedded credentials." };
    }
    if (parsed.port) {
        return { ok: false, error: "Supabase URL must not specify a custom port." };
    }
    if (parsed.pathname !== "/" && parsed.pathname !== "") {
        return {
            ok: false,
            error: "Enter only the base Supabase Project URL without a path (e.g. https://abcdefgh1234.supabase.co).",
        };
    }
    if (parsed.search || parsed.hash) {
        return {
            ok: false,
            error: "Supabase URL must not include query parameters or hash fragments.",
        };
    }

    const hostname = parsed.hostname.toLowerCase();
    const match = hostname.match(SUPABASE_HOSTNAME_RE);
    if (!match) {
        return {
            ok: false,
            error: "Supabase URL must match https://<project-ref>.supabase.co.",
        };
    }

    const ref = match[1];
    if (ref.startsWith("-") || ref.endsWith("-")) {
        return {
            ok: false,
            error: "Supabase project ref cannot start or end with a hyphen.",
        };
    }

    return {
        ok: true,
        url: `https://${ref}.supabase.co`,
        ref,
    };
}

/**
 * Validates a PostgreSQL connection URL while blocking loopback, link-local,
 * cloud metadata, and private RFC1918 hosts to prevent SSRF.
 */
export function validatePostgresUrl(
    raw: string,
): { ok: true; url: string } | { ok: false; error: string } {
    const trimmed = raw.trim();
    if (!trimmed) {
        return { ok: false, error: "PostgreSQL URL is required." };
    }

    let parsed: URL;
    try {
        parsed = new URL(trimmed);
    } catch {
        return {
            ok: false,
            error: "Enter a valid PostgreSQL connection URL (postgresql://...).",
        };
    }

    if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
        return {
            ok: false,
            error: "PostgreSQL URL must start with postgres:// or postgresql://.",
        };
    }

    const rawHost = parsed.host;
    const rawHostname = parsed.hostname.replace(/^\[|\]$/g, "").trim();
    if (!rawHostname) {
        return { ok: false, error: "PostgreSQL URL must include a database host." };
    }
    if (rawHost.includes("%") || rawHostname.includes("%")) {
        return {
            ok: false,
            error: "PostgreSQL host cannot contain percent-encoded characters.",
        };
    }

    // Re-parse under https:// so WHATWG normalizes shorthand, octal, hex, and decimal IPv4 aliases
    let normalizedHostname: string;
    try {
        const special = new URL(`https://${rawHost}`);
        normalizedHostname = special.hostname
            .replace(/^\[|\]$/g, "")
            .replace(/\.+$/, "")
            .toLowerCase();
    } catch {
        return { ok: false, error: "PostgreSQL URL contains an invalid host." };
    }

    if (!normalizedHostname || normalizedHostname.includes("%")) {
        return { ok: false, error: "PostgreSQL URL contains an invalid host." };
    }

    if (isPrivateOrMetadataHost(normalizedHostname)) {
        return {
            ok: false,
            error: "PostgreSQL host cannot point to localhost, private networks, or cloud metadata addresses.",
        };
    }

    return { ok: true, url: trimmed };
}

function buildSqliteAuthBlueprint(): string {
    return `<backend_blueprint mode="sqlite" auth="enabled">
Built-in Authentication Blueprint (Local SQLite):
- Keep SQLite (\`better-sqlite3@12\`) in \`lib/db.ts\` as your single database helper and ensure \`users\` and \`sessions\` tables are created idempotently with \`CREATE TABLE IF NOT EXISTS\` on startup.
- Install password hashing via terminal: \`npm install bcryptjs @types/bcryptjs --yes\`.
- Create \`lib/auth.ts\` starting with \`import "server-only";\`:
  - Read \`const secret = process.env.AUTH_SECRET;\` and throw an explicit \`Error\` immediately if \`!secret\` — NEVER hardcode a fallback secret string.
  - Hash and verify passwords with \`bcryptjs\` (cost >= 10).
  - Issue and verify HMAC-SHA256 signed session tokens (using \`node:crypto\` \`createHmac\` and \`timingSafeEqual\`) stored in an \`HttpOnly\`, \`SameSite=Lax\`, \`Path=/\` cookie (\`Secure\` when \`process.env.NODE_ENV === "production"\`).
  - Persist session records in SQLite \`sessions\` table so logout and expiry are enforced server-side.
- Implement Route Handlers (all with \`export const runtime = "nodejs";\` and \`export const dynamic = "force-dynamic";\`, Zod validation, and parameterized queries only):
  - \`app/api/auth/signup/route.ts\` (POST)
  - \`app/api/auth/login/route.ts\` (POST)
  - \`app/api/auth/logout/route.ts\` (POST)
  - \`app/api/auth/me/route.ts\` (GET)
- Build \`/login\` (\`app/login/page.tsx\`) and \`/signup\` (\`app/signup/page.tsx\`) pages plus clear sign-out controls and server/client session checks so protected flows redirect or prompt cleanly.
</backend_blueprint>`;
}

function buildNeonPostgresBlueprint(authEnabled: boolean): string {
    const authSection = authEnabled
        ? `
Built-in Authentication (Enabled):
- Also install \`bcryptjs\` and \`@types/bcryptjs\` via terminal: \`npm install bcryptjs @types/bcryptjs --yes\`.
- Add an idempotent \`users\` table (and optional \`sessions\` table) in PostgreSQL inside \`lib/db.ts\` schema bootstrap:
  \`CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, password_hash TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())\`.
- Create \`lib/auth.ts\` starting with \`import "server-only";\`:
  - Read \`process.env.AUTH_SECRET\` and throw an explicit \`Error\` immediately if \`!process.env.AUTH_SECRET\` — NEVER hardcode a fallback secret string!
  - Hash and verify passwords with \`bcryptjs\`.
  - Sign and verify session tokens using HMAC-SHA256 (\`node:crypto\` \`createHmac\` + \`timingSafeEqual\`) in an \`HttpOnly\`, \`SameSite=Lax\`, \`Path=/\` cookie (\`Secure\` when \`process.env.NODE_ENV === "production"\`).
- Implement Route Handlers (\`runtime = "nodejs"\`, \`dynamic = "force-dynamic"\`, Zod input validation, parameterized \`$1, $2\` queries):
  - \`app/api/auth/signup/route.ts\` (POST)
  - \`app/api/auth/login/route.ts\` (POST)
  - \`app/api/auth/logout/route.ts\` (POST)
  - \`app/api/auth/me/route.ts\` (GET)
- Build \`/login\` and \`/signup\` App Router pages, a working sign-out action, and session-aware protection for user-owned records.`
        : `
Authentication:
- Authentication is not required unless explicitly requested by the user prompt.`;

    return `<backend_blueprint mode="neon_postgres" auth="${authEnabled ? "enabled" : "disabled"}">
OVERRIDE — Managed Neon PostgreSQL Backend:
This project is configured to use a live Managed Neon PostgreSQL database instead of local SQLite.
- Ignore any default SQLite / \`better-sqlite3\` / \`data/app.db\` instructions in the base prompt or role instructions. Do NOT install or import \`better-sqlite3\`, and do NOT create \`data/app.db\`.
- Install PostgreSQL dependencies via terminal FIRST: \`npm install pg @types/pg --yes\`.
- Keep ONLY ONE database helper module at \`lib/db.ts\` starting with \`import "server-only";\`:
  - Throw a clear \`Error\` immediately if \`!process.env.DATABASE_URL\` — NEVER hardcode a fallback connection string.
  - Create and cache a single \`Pool\` from \`pg\` on \`globalThis\` in development with:
    \`new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } })\`
  - Implement an idempotent async \`ensureSchema()\` helper (deduplicated with an in-flight promise) that executes \`CREATE TABLE IF NOT EXISTS ...\` (and realistic idempotent seed rows when empty) on startup.
- Always use parameterized SQL queries ONLY (\`$1, $2, ...\`) — NEVER interpolate values into SQL strings.
- All API Route Handlers (\`app/api/**/route.ts\`) that access the database must export \`export const runtime = "nodejs";\` and \`export const dynamic = "force-dynamic";\`, validate inputs with \`zod\`, and never import \`lib/db.ts\` into \`"use client"\` files.${authSection}
</backend_blueprint>`;
}

function buildSupabaseBlueprint(authEnabled: boolean): string {
    const authSection = authEnabled
        ? `
Built-in Supabase Authentication (Enabled):
- Wire Supabase Auth (email + password) end-to-end:
  - Build \`/login\` (\`app/login/page.tsx\`) using \`supabase.auth.signInWithPassword\`.
  - Build \`/signup\` (\`app/signup/page.tsx\`) using \`supabase.auth.signUp\`.
  - Provide a working sign-out button calling \`supabase.auth.signOut\` and refreshing router state.
  - Perform server-side session checks via \`const supabase = await createClient(); const { data: { user } } = await supabase.auth.getUser();\` in Server Components and Route Handlers.
  - Scope database queries and RLS policies to \`auth.uid() = user_id\` where records belong to signed-in users.`
        : `
Authentication:
- Authentication is not required unless explicitly requested by the user prompt; configure RLS policies appropriately for your app's access model.`;

    return `<backend_blueprint mode="supabase" auth="${authEnabled ? "enabled" : "disabled"}">
OVERRIDE — Supabase Backend:
This project is configured to use Supabase instead of local SQLite.
- Ignore any default SQLite / \`better-sqlite3\` / \`data/app.db\` instructions in the base prompt or role instructions. Do NOT install or import \`better-sqlite3\`, and do NOT create \`data/app.db\`.
- Install Supabase dependencies via terminal FIRST: \`npm install @supabase/supabase-js @supabase/ssr --yes\`.
- Create browser and server Supabase clients:
  - \`lib/supabase/client.ts\`: exports \`createClient()\` using \`createBrowserClient\` from \`@supabase/ssr\` with \`process.env.NEXT_PUBLIC_SUPABASE_URL!\` and \`process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!\`.
  - \`lib/supabase/server.ts\`: exports async \`createClient()\` using \`createServerClient\` from \`@supabase/ssr\` and Next.js 15 \`await cookies()\` from \`next/headers\` (\`getAll\` / \`setAll\` wrapped safely for Server Components).
- Security boundary: \`process.env.SUPABASE_SERVICE_ROLE_KEY\` (if configured) is strictly server-only. NEVER reference or import \`SUPABASE_SERVICE_ROLE_KEY\` inside any \`"use client"\` file or client bundle.
- Include a complete, idempotent \`supabase/schema.sql\` file in the project root with:
  - \`CREATE TABLE IF NOT EXISTS ...\` definitions for every application table.
  - \`ALTER TABLE ... ENABLE ROW LEVEL SECURITY;\` and explicit \`CREATE POLICY\` statements for every table.
- Handle missing schema/table responses gracefully in Route Handlers and UI (show clear setup guidance referencing \`supabase/schema.sql\` instead of crashing with an unhandled 500).${authSection}
</backend_blueprint>`;
}

/**
 * Generates the backend & authentication architecture blueprint appended to the
 * agent system prompt based on the project's configured backend mode and auth flag.
 */
export function getBackendBlueprint(
    mode: BackendModeValue,
    authEnabled: boolean,
): string {
    switch (mode) {
        case "SQLITE":
            return authEnabled ? buildSqliteAuthBlueprint() : "";
        case "NEON_POSTGRES":
            return buildNeonPostgresBlueprint(authEnabled);
        case "SUPABASE":
            return buildSupabaseBlueprint(authEnabled);
        default:
            return "";
    }
}
