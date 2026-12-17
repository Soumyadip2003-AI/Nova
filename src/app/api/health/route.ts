import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { reportError } from "@/lib/logger";
import { withTimeoutAndRetry } from "@/lib/resilience";

export const dynamic = "force-dynamic";

export async function GET() {
  const startedAt = Date.now();

  const checks = {
    database: false,
    clerk: Boolean(process.env.CLERK_SECRET_KEY && process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY),
    ai: Boolean(
      process.env.OPENAI_API_KEY ||
        process.env.ANTHROPIC_API_KEY ||
        process.env.GEMINI_API_KEY,
    ),
    e2b: Boolean(process.env.E2B_API_KEY),
    inngest: Boolean(process.env.INNGEST_EVENT_KEY || process.env.NODE_ENV !== "production"),
  };

  try {
    await withTimeoutAndRetry(
      () => prisma.$queryRaw`SELECT 1`,
      {
        service: "database",
        operation: "health_check",
        timeoutMs: 4000,
        retries: 1,
        baseDelayMs: 150,
      },
    );
    checks.database = true;

    return NextResponse.json(
      {
        status: "ok",
        timestamp: new Date().toISOString(),
        latencyMs: Date.now() - startedAt,
        checks,
      },
      {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (error) {
    await reportError("health_check.database_unavailable", error, {
      service: "database",
      operation: "health_check",
      durationMs: Date.now() - startedAt,
    });

    return NextResponse.json(
      {
        status: "unavailable",
        timestamp: new Date().toISOString(),
        latencyMs: Date.now() - startedAt,
        checks,
      },
      {
        status: 503,
        headers: { "Cache-Control": "no-store" },
      },
    );
  }
}
