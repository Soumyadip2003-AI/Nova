import { prisma } from "./db";
import { auth } from "@clerk/nextjs/server";
import { UserPlan, type Usage } from "@/generated/prisma";
import { logger } from "./logger";
import { withTimeoutAndRetry } from "./resilience";

// Plan configuration
const FREE_POINTS = 5;  // Match Clerk pricing page (5 monthly credits)
const PRO_POINTS = 100;
const DURATION = 30 * 24 * 60 * 60 * 1000; // 30 days in ms: Free periods, and Pro when Clerk gives no billing date
const GENERATION_COST = 1;
// Builds one user may run at the same time. Credits are the monthly limit;
// this keeps one account from flooding the sandboxes with parallel builds.
export const MAX_PARALLEL_BUILDS = { FREE: 1, PRO: 3 } as const;

export class InsufficientCreditsError extends Error {
    constructor() {
        super("Insufficient credits");
        this.name = "InsufficientCreditsError";
    }
}

// Get credits based on plan
function getCreditsForPlan(plan: UserPlan): number {
    return plan === UserPlan.PRO ? PRO_POINTS : FREE_POINTS;
}

// Check if user has Pro plan using Clerk's has() function (synchronous)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function checkProPlanFromHas(has: any): boolean {
    if (!has) return false;

    try {
        // Check various plan name formats that Clerk might use
        if (has({ plan: "pro" })) return true;
        if (has({ plan: "Pro" })) return true;
        if (has({ plan: "PRO" })) return true;
    } catch (error) {
        console.error("Error checking has():", error);
    }

    return false;
}

const ACTIVE_ITEM = new Set(["active", "past_due", "upcoming"]);

/**
 * The user's Pro subscription as Clerk Billing records it: whether it is
 * active, and when the paid period ends. null when Clerk cannot be asked (a
 * network or API error): callers then leave the stored plan as it is, so an
 * outage never downgrades a paying user.
 */
async function clerkPro(userId: string): Promise<{ pro: boolean; periodEnd: Date | null } | null> {
    try {
        const { clerkClient } = await import("@clerk/nextjs/server");
        const subscription = await withTimeoutAndRetry(
            async () => (await clerkClient()).billing.getUserBillingSubscription(userId),
            {
                service: "clerk",
                operation: "getUserBillingSubscription",
                timeoutMs: 5000,
                retries: 1,
                baseDelayMs: 200,
            },
        );
        const item = subscription.subscriptionItems.find((i) =>
            ACTIVE_ITEM.has(i.status) && /pro/i.test(`${i.plan?.slug ?? ""} ${i.plan?.name ?? ""}`));
        return { pro: !!item, periodEnd: item?.periodEnd ? new Date(item.periodEnd) : null };
    } catch (error) {
        // No subscription at all is a definite "not Pro".
        if ((error as { status?: number })?.status === 404) return { pro: false, periodEnd: null };
        logger.warn("clerk.subscription_lookup_failed", {
            service: "clerk",
            operation: "getUserBillingSubscription",
            userId,
            error,
        });
        return null;
    }
}

/** When a new Pro period ends: Clerk's billing date if it has one in the future, else 30 days. */
function proPeriodEnd(periodEnd: Date | null | undefined, now = new Date()): Date {
    return periodEnd && periodEnd > now ? periodEnd : new Date(now.getTime() + DURATION);
}

/** The user's usage row, created with a Free allowance on first use. */
async function findOrCreateUsage(userId: string): Promise<Usage> {
    const existing = await prisma.usage.findUnique({ where: { key: userId } });
    if (existing) return existing;
    return prisma.usage.upsert({
        where: { key: userId },
        update: {},
        create: { key: userId, points: FREE_POINTS, expire: new Date(Date.now() + DURATION), plan: UserPlan.FREE },
    });
}

/**
 * Starts a new credit period when the old one has ended.
 *
 * Pro is confirmed with Clerk first: downgrades used to arrive only by
 * webhook, so a missed cancellation kept a user on Pro, refilled to 100 every
 * month, for good. Confirmed Pro periods end on Clerk's billing date, so
 * credits refill when the user is billed.
 *
 * Compare-and-set on the old expiry: two requests that both see the period
 * ended renew it once (each used to reset it, which could undo a charge).
 */
async function renewIfExpired(usage: Usage): Promise<Usage> {
    const now = new Date();
    if (usage.expire >= now) return usage;

    let plan = usage.plan;
    let expire = new Date(now.getTime() + DURATION);
    if (plan === UserPlan.PRO) {
        const clerk = await clerkPro(usage.key);
        if (clerk && !clerk.pro) plan = UserPlan.FREE;
        else expire = proPeriodEnd(clerk?.periodEnd, now);
    }

    const { count } = await prisma.usage.updateMany({
        where: { key: usage.key, expire: usage.expire },
        data: { plan, points: getCreditsForPlan(plan), expire },
    });
    if (count) {
        console.log(`User ${usage.key} renewed: ${getCreditsForPlan(plan)} credits on ${plan} until ${expire.toISOString()}`);
    }
    // Lost the race or not: the row now holds the current period.
    return (await prisma.usage.findUnique({ where: { key: usage.key } })) ?? usage;
}

export async function consumeCredits() {
    const { userId } = await auth();
    if (!userId) {
        throw new Error("Unauthorized");
    }

    return consumeCreditsForUser(userId);
}

// Version that accepts userId directly (for use in background jobs like Inngest)
// Returns usage status without authentication context
export async function getUsageStatusForUser(userId: string) {
    if (!userId) {
        throw new Error("User ID required");
    }

    const usage = await renewIfExpired(await findOrCreateUsage(userId));

    return {
        points: usage.points,
        limit: getCreditsForPlan(usage.plan),
        resetDate: usage.expire,
        plan: usage.plan,
    };
}

// Version that accepts userId directly (for use in background jobs like Inngest)
export async function consumeCreditsForUser(userId: string) {
    if (!userId) {
        throw new Error("Unauthorized");
    }

    await renewIfExpired(await findOrCreateUsage(userId));

    // ATOMIC OPERATION: Decrement credits with database-level protection
    // Database has CHECK constraint (points >= 0) to prevent negative credits
    // This prevents race conditions where multiple requests consume credits simultaneously
    try {
        const updatedUsage = await prisma.usage.update({
            where: {
                key: userId,
            },
            data: {
                points: {
                    decrement: GENERATION_COST,
                },
            },
        });

        return updatedUsage;
    } catch (error) {
        // If update failed due to check constraint, user has insufficient credits
        // Prisma error code P2025 = Record not found (shouldn't happen here)
        // PostgreSQL native error code 23514 = CHECK constraint violation
        // Check for both Prisma wrapped errors and raw DB errors
        if (error && typeof error === 'object' && 'code' in error) {
            // Check for PostgreSQL check constraint error (wrapped by Prisma)
            if (error.code === '23514' || error.code === 'P2034') {
                throw new InsufficientCreditsError();
            }
        }

        // For any database constraint violation in message, treat as insufficient credits
        const errorMessage = error instanceof Error ? error.message : '';
        if (errorMessage.includes('Usage_points_check') ||
            errorMessage.includes('check constraint') ||
            errorMessage.includes('violates check constraint')) {
            throw new InsufficientCreditsError();
        }

        // Re-throw other errors
        throw error;
    }
}

export async function getUsageStatus() {
    const { userId, has } = await auth();
    if (!userId) {
        throw new Error("User not authenticated");
    }

    try {
        let usage = await findOrCreateUsage(userId);

        // Clerk's session says Pro but the database says Free: the upgrade
        // webhook has not arrived yet. Upgrade now, with the full Pro allowance.
        if (checkProPlanFromHas(has) && usage.plan === UserPlan.FREE) {
            usage = await upgradeUserToPro(userId);
        }

        usage = await renewIfExpired(usage);

        return {
            remainingPoints: usage.points,
            msBeforeNext: Math.max(0, usage.expire.getTime() - Date.now()),
            consumedPoints: getCreditsForPlan(usage.plan) - usage.points,
            plan: usage.plan === UserPlan.PRO ? "PRO" as const : "FREE" as const,
            totalCredits: getCreditsForPlan(usage.plan),
        };
    } catch (error) {
        console.error("getUsageStatus error:", error);
        return {
            remainingPoints: FREE_POINTS,
            msBeforeNext: DURATION,
            consumedPoints: 0,
            plan: "FREE" as const,
            totalCredits: FREE_POINTS,
        };
    }
}

/**
 * Why a new build may not start now, or null when it may. Builds already
 * running are capped per plan; credits are charged when a build starts.
 * Stuck builds (no progress for STALL_MS) do not count, so one never blocks
 * every other project.
 */
export async function buildBlockReason(
    userId: string,
    status: { remainingPoints: number; plan: "PRO" | "FREE" },
): Promise<{ code: "TOO_MANY_REQUESTS" | "PRECONDITION_FAILED"; message: string } | null> {
    if (status.remainingPoints < 1) {
        return { code: "TOO_MANY_REQUESTS", message: "You have run out of credits" };
    }
    // Imported here: cleanup-thinking imports this module (refunds).
    const { STALL_MS } = await import("@/inngest/cleanup-thinking");
    const max = MAX_PARALLEL_BUILDS[status.plan];
    const running = await prisma.message.count({
        where: { type: "THINKING", updatedAt: { gte: new Date(Date.now() - STALL_MS) }, project: { userId } },
    });
    if (running < max) return null;
    return {
        code: "PRECONDITION_FAILED",
        message: max === 1
            ? "A build is already running. Send this again when it finishes, or go Pro to run 3 at once."
            : `You already have ${running} builds running, the most at once. Send this again when one finishes.`,
    };
}

// Get subscription status
export async function getSubscriptionStatus() {
    const { userId, has } = await auth();
    if (!userId) {
        throw new Error("User not authenticated");
    }

    const hasPro = checkProPlanFromHas(has);

    return {
        plan: hasPro ? "PRO" as const : "FREE" as const,
        isActive: true,
    };
}

// Upgrade a user to Pro; the new period ends on Clerk's billing date when it has one.
export async function upgradeUserToPro(userId: string) {
    const clerk = await clerkPro(userId);
    const usage = await ensureUserPlan(userId, UserPlan.PRO, proPeriodEnd(clerk?.periodEnd));
    console.log(`Upgraded user ${userId} to Pro with ${PRO_POINTS} credits until ${usage.expire.toISOString()}`);
    return usage;
}

export async function downgradeUserToFree(userId: string) {
    const usage = await ensureUserPlan(userId, UserPlan.FREE);
    console.log(`Downgraded user ${userId} to Free with ${FREE_POINTS} credits`);
    return usage;
}

export async function setUserPlan(userId: string, plan: UserPlan) {
    if (!userId) {
        throw new Error("User ID required");
    }

    const now = new Date();
    const resetDate = new Date(now.getTime() + DURATION);
    const planCredits = getCreditsForPlan(plan);

    return prisma.usage.upsert({
        where: { key: userId },
        update: {
            plan,
            points: planCredits,
            expire: resetDate,
        },
        create: {
            key: userId,
            plan,
            points: planCredits,
            expire: resetDate,
        },
    });
}

export async function ensureUserPlan(userId: string, plan: UserPlan, expire?: Date) {
    if (!userId) {
        throw new Error("User ID required");
    }

    const resetDate = expire ?? new Date(Date.now() + DURATION);
    const planCredits = getCreditsForPlan(plan);

    const usage = await prisma.usage.findUnique({
        where: { key: userId },
    });

    if (!usage) {
        return prisma.usage.create({
            data: {
                key: userId,
                plan,
                points: planCredits,
                expire: resetDate,
            },
        });
    }

    if (usage.plan !== plan) {
        return prisma.usage.update({
            where: { key: userId },
            data: {
                plan,
                points: planCredits,
                expire: resetDate,
            },
        });
    }

    return renewIfExpired(usage);
}

/**
 * Refunds credits if an operation fails after consumption, never past the
 * plan's allowance: a build charged in one period and refunded after the
 * renewal used to leave 101 of 100.
 */
export async function refundCreditsForUser(userId: string, amount: number = GENERATION_COST) {
    try {
        const usage = await prisma.usage.findUnique({ where: { key: userId } });
        if (!usage) return null;
        const cap = getCreditsForPlan(usage.plan);
        await prisma.usage.updateMany({
            where: { key: userId, points: { lte: cap - amount } },
            data: { points: { increment: amount } },
        });
        const updatedUsage = await prisma.usage.findUnique({ where: { key: userId } });
        console.log(`Refunded up to ${amount} credits to user ${userId}. New balance: ${updatedUsage?.points}`);
        return updatedUsage;
    } catch (error) {
        console.error(`Failed to refund ${amount} credits to user ${userId}:`, error);
        throw error;
    }
}
