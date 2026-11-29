import { inngest } from "./client";
import { prisma } from "@/lib/db";
import { ERROR_MESSAGES, ThinkingErrorType } from "@/lib/thinking-helpers";
import { refundCreditsForUser } from "@/lib/usage";

// A build is stuck when its thinking log has not changed for this long. Every
// step the agent takes rewrites the log (and so bumps updatedAt); the longest
// single step is one model call, which Vercel caps at 300 seconds.
export const STALL_MS = 10 * 60 * 1000;
// Upper bound for any build, even one still making progress.
export const MAX_BUILD_MS = 45 * 60 * 1000;

/**
 * Stops builds that are stuck: cancels the Inngest run, replaces the thinking
 * message with an error and refunds the credit.
 *
 * Builds used to be judged by age alone (15 minutes after they started), so a
 * large build on GPT-6.2 Sol or Astra that was still working was killed, shown
 * as "took too long", left running in the background and not refunded.
 */
/** True when a thinking message has stopped making progress (see STALL_MS, MAX_BUILD_MS). */
export function isStalled(m: { updatedAt: Date; createdAt: Date }, now = Date.now()) {
  return m.updatedAt.getTime() < now - STALL_MS || m.createdAt.getTime() < now - MAX_BUILD_MS;
}

export async function stopStalledBuilds(now = Date.now(), projectId?: string) {
  const stalled = await prisma.message.findMany({
    where: {
      type: "THINKING",
      ...(projectId ? { projectId } : {}),
      OR: [
        { updatedAt: { lt: new Date(now - STALL_MS) } },
        { createdAt: { lt: new Date(now - MAX_BUILD_MS) } },
      ],
    },
    select: { id: true, projectId: true, project: { select: { userId: true } } },
  });

  let stopped = 0;
  for (const msg of stalled) {
    await inngest.send({ name: "code-agent/cancel", data: { projectId: msg.projectId } });
    // deleteMany so a build that finished or failed meanwhile (and already
    // removed its thinking message, and refunded if needed) is left alone.
    const { count } = await prisma.message.deleteMany({ where: { id: msg.id, type: "THINKING" } });
    if (!count) continue;
    await prisma.message.create({
      data: {
        projectId: msg.projectId,
        content: ERROR_MESSAGES[ThinkingErrorType.AGENT_TIMEOUT](),
        role: "ASSISTANT",
        type: "ERROR",
      },
    });
    await refundCreditsForUser(msg.project.userId).catch((e) => console.error("Refund after stalled build failed:", e));
    stopped++;
  }
  return { found: stalled.length, stopped };
}

export const cleanupOrphanedThinkingMessages = inngest.createFunction(
  {
    id: "cleanup-orphaned-thinking",
    name: "Cleanup Orphaned Thinking Messages"
  },
  // Backstop every 6 hours (refunds for builds nobody is watching are not
  // urgent). Every 5 minutes kept the Neon database from ever pausing
  // (it pauses after 5 idle minutes), which used up the free plan's compute
  // hours and took the whole site down. Projects someone is looking at are
  // checked on each message fetch instead (messages.getMany).
  { cron: "0 */6 * * *" },
  async ({ step }) => {
    // Preview deployments get their own Inngest branch environment, each with
    // its own copy of this cron, but they share the production database. Old
    // previews kept failing live builds with whatever cleanup rule they were
    // built with, so only the production deployment may clean up.
    if (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== "production") {
      return { skipped: `not production (${process.env.VERCEL_ENV})` };
    }
    const result = await step.run("stop-stalled-builds", () => stopStalledBuilds());
    if (result.stopped > 0) console.warn(`Stopped ${result.stopped} stalled build(s)`);
    return result;
  }
);
