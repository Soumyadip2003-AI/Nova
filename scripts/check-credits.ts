// Self-check for credit renewal, refunds and the parallel-build cap.
// Writes rows, so run it only against a throwaway database branch, never production:
//   neonctl branches create --name credits-check ...; DATABASE_URL=<branch url> CLERK_SECRET_KEY=... npx tsx scripts/check-credits.ts
import assert from "node:assert/strict";
import { prisma } from "../src/lib/db";
import { buildBlockReason, consumeCreditsForUser, getUsageStatusForUser, refundCreditsForUser } from "../src/lib/usage";

const DAY = 24 * 60 * 60 * 1000;
const key = `credits_check_${Date.now()}`; // not a Clerk user: Clerk answers "no subscription"
const row = () => prisma.usage.findUniqueOrThrow({ where: { key } });
const set = (data: { points?: number; expire?: Date; plan?: "FREE" | "PRO" }) => prisma.usage.update({ where: { key }, data });

async function main() {
    // First use creates a Free row with 5 credits.
    assert.equal((await getUsageStatusForUser(key)).points, 5);

    // An ended Free period renews to 5 credits for 30 days.
    await set({ points: 1, expire: new Date(Date.now() - 1000) });
    const renewed = await getUsageStatusForUser(key);
    assert.equal(renewed.points, 5);
    assert.ok(Math.abs(renewed.resetDate.getTime() - (Date.now() + 30 * DAY)) < 60_000);

    // Two builds charged at the moment of renewal renew once: 5 - 2 = 3 (each used to reset).
    await set({ points: 0, expire: new Date(Date.now() - 1000) });
    await Promise.all([consumeCreditsForUser(key), consumeCreditsForUser(key)]);
    assert.equal((await row()).points, 3);

    // Refunds stop at the plan's allowance.
    await set({ points: 5 });
    await refundCreditsForUser(key);
    assert.equal((await row()).points, 5);
    await set({ points: 4 });
    await refundCreditsForUser(key);
    assert.equal((await row()).points, 5);

    // A Pro row whose period ended, with no Pro subscription in Clerk, renews as Free.
    await set({ plan: "PRO", points: 40, expire: new Date(Date.now() - 1000) });
    const downgraded = await getUsageStatusForUser(key);
    assert.equal(downgraded.plan, "FREE");
    assert.equal(downgraded.points, 5);

    // Parallel builds: Free runs one at a time; a stuck build does not count.
    const project = await prisma.project.create({ data: { name: "credits check", userId: key } });
    assert.equal(await buildBlockReason(key, { remainingPoints: 5, plan: "FREE" }), null);
    const thinking = await prisma.message.create({ data: { projectId: project.id, content: "", role: "ASSISTANT", type: "THINKING" } });
    assert.equal((await buildBlockReason(key, { remainingPoints: 5, plan: "FREE" }))?.code, "PRECONDITION_FAILED");
    assert.equal(await buildBlockReason(key, { remainingPoints: 5, plan: "PRO" }), null);
    await prisma.$executeRaw`UPDATE "Message" SET "updatedAt" = now() - interval '11 minutes' WHERE id = ${thinking.id}`;
    assert.equal(await buildBlockReason(key, { remainingPoints: 5, plan: "FREE" }), null);
    assert.equal((await buildBlockReason(key, { remainingPoints: 0, plan: "PRO" }))?.code, "TOO_MANY_REQUESTS");

    await prisma.project.delete({ where: { id: project.id } });
    await prisma.usage.delete({ where: { key } });
    console.log("credits self-check: ok");
}

main().finally(() => prisma.$disconnect());
