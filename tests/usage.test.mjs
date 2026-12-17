import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./helpers/load-ts.mjs";

const UserPlan = { FREE: "FREE", PRO: "PRO" };

function createUsageHarness({ userId = "user-1", initialRow = null } = {}) {
  let row = initialRow;
  const prisma = {
    usage: {
      findUnique: async ({ where }) => (row && row.key === where.key ? { ...row } : null),
      upsert: async ({ create }) => {
        if (!row) row = { ...create };
        return { ...row };
      },
      updateMany: async ({ where, data }) => {
        if (!row || row.key !== where.key) return { count: 0 };
        if (where.expire && row.expire.getTime() !== where.expire.getTime()) return { count: 0 };
        if (where.points?.gte !== undefined && row.points < where.points.gte) return { count: 0 };
        if (data.points?.decrement) {
          const next = row.points - data.points.decrement;
          if (next < 0) {
            throw Object.assign(new Error("new row violates check constraint \"Usage_points_check\""), { code: "23514" });
          }
          row = { ...row, points: next };
        } else if (data.points?.increment) {
          row = { ...row, points: row.points + data.points.increment };
        } else {
          row = { ...row, ...data };
        }
        return { count: 1 };
      },
      update: async ({ where, data }) => {
        if (!row || row.key !== where.key) throw new Error("Missing row");
        if (data.points?.decrement) {
          const next = row.points - data.points.decrement;
          if (next < 0) {
            throw Object.assign(new Error("new row violates check constraint \"Usage_points_check\""), { code: "23514" });
          }
          row = { ...row, points: next };
        } else if (data.points?.increment) {
          row = { ...row, points: row.points + data.points.increment };
        } else {
          row = { ...row, ...data };
        }
        return { ...row };
      },
    },
  };

  const usage = loadTs("src/lib/usage.ts", {
    "./db": { prisma },
    "@clerk/nextjs/server": {
      auth: async () => ({ userId, has: () => false }),
      clerkClient: async () => ({
        billing: {
          getUserBillingSubscription: async () => {
            throw Object.assign(new Error("Clerk outage"), { status: 503 });
          },
        },
      }),
    },
    "@/generated/prisma": { UserPlan },
  });

  return { usage, getRow: () => row };
}

test("Usage credits reject unauthenticated calls and decrement on consumption", async () => {
  const anon = createUsageHarness({ userId: null });
  await assert.rejects(() => anon.usage.consumeCredits(), /Unauthorized/);

  const future = new Date(Date.now() + 86_400_000);
  const { usage, getRow } = createUsageHarness({
    userId: "user-1",
    initialRow: { key: "user-1", plan: UserPlan.FREE, points: 2, expire: future },
  });

  await usage.consumeCreditsForUser("user-1");
  assert.equal(getRow().points, 1);

  await usage.consumeCreditsForUser("user-1");
  assert.equal(getRow().points, 0);

  await assert.rejects(
    () => usage.consumeCreditsForUser("user-1"),
    (err) => err.name === "InsufficientCreditsError",
  );
});

test("Expired Pro period preserves Pro plan during Clerk outage instead of wrongly downgrading", async () => {
  const past = new Date(Date.now() - 60_000);
  const { usage, getRow } = createUsageHarness({
    userId: "pro-1",
    initialRow: { key: "pro-1", plan: UserPlan.PRO, points: 0, expire: past },
  });

  const status = await usage.getUsageStatusForUser("pro-1");
  assert.equal(status.plan, UserPlan.PRO);
  assert.equal(getRow().points, 100);
  assert.ok(getRow().expire.getTime() > Date.now());
});

test("Parallel build caps remain bounded for FREE and PRO plans", () => {
  const { usage } = createUsageHarness();
  assert.equal(usage.MAX_PARALLEL_BUILDS.FREE, 1);
  assert.equal(usage.MAX_PARALLEL_BUILDS.PRO, 3);
});
