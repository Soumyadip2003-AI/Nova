import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./helpers/load-ts.mjs";

const { redactSecrets } = loadTs("src/lib/logger.ts");
const { withTimeoutAndRetry, ServiceTimeoutError } = loadTs("src/lib/resilience.ts");

test("Structured logger secret redaction masks API keys, Bearer tokens, and DB passwords", () => {
  const syntheticOpenAi = ["sk", "proj", "a".repeat(24)].join("-");
  const syntheticGh = ["github", "pat", "b".repeat(24)].join("_");
  const raw = `Auth Bearer ${syntheticOpenAi} token=${syntheticGh} db=postgresql://admin:supersecret@db.example.com/nova`;
  const clean = redactSecrets(raw);

  assert.equal(clean.includes(syntheticOpenAi), false);
  assert.equal(clean.includes(syntheticGh), false);
  assert.equal(clean.includes("supersecret"), false);
  assert.match(clean, /\[REDACTED/);
});

test("withTimeoutAndRetry retries transient 503 errors, recovers, and fails fast on 400", async () => {
  let attempts = 0;
  const result = await withTimeoutAndRetry(
    async () => {
      attempts++;
      if (attempts < 2) throw Object.assign(new Error("Temporary outage"), { status: 503 });
      return "recovered";
    },
    { service: "clerk", operation: "test", timeoutMs: 500, retries: 2, baseDelayMs: 10 },
  );
  assert.equal(result, "recovered");
  assert.equal(attempts, 2);

  let badAttempts = 0;
  await assert.rejects(
    () =>
      withTimeoutAndRetry(
        async () => {
          badAttempts++;
          throw Object.assign(new Error("Bad request"), { status: 400 });
        },
        { service: "openai", operation: "test", timeoutMs: 500, retries: 3, baseDelayMs: 10 },
      ),
    /Bad request/,
  );
  assert.equal(badAttempts, 1, "Non-retryable 400 must fail fast without retrying");

  await assert.rejects(
    () =>
      withTimeoutAndRetry(
        () => new Promise(() => {}),
        { service: "e2b", operation: "sandbox", timeoutMs: 30, retries: 0, baseDelayMs: 10 },
      ),
    (err) => err instanceof ServiceTimeoutError && err.service === "e2b",
  );
});

test("Health route returns 200 ok with no-store when DB responds and 503 when DB fails", async () => {
  const makeHealth = (shouldFail) =>
    loadTs("src/app/api/health/route.ts", {
      "next/server": {
        NextResponse: {
          json: (body, init = {}) => ({ status: init.status ?? 200, headers: init.headers ?? {}, body }),
        },
      },
      "@/lib/db": {
        prisma: {
          $queryRaw: async () => {
            if (shouldFail) throw new Error("Connection refused");
            return [{ "?column?": 1 }];
          },
        },
      },
    });

  const ok = await makeHealth(false).GET();
  assert.equal(ok.status, 200);
  assert.equal(ok.body.status, "ok");
  assert.equal(ok.body.checks.database, true);
  assert.equal(ok.headers["Cache-Control"], "no-store");

  const down = await makeHealth(true).GET();
  assert.equal(down.status, 503);
  assert.equal(down.body.status, "unavailable");
  assert.equal(down.body.checks.database, false);
  assert.equal(down.headers["Cache-Control"], "no-store");
});
