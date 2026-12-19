import { NextResponse } from "next/server";
import { stopStalledBuilds } from "@/inngest/cleanup-thinking";
import { isDebugRouteEnabled } from "@/lib/debug-guard";
import { reportError } from "@/lib/logger";

/**
 * Manual trigger for the stalled-build cleanup (development only).
 * GET /api/cleanup-thinking
 */
export async function GET() {
  if (!isDebugRouteEnabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  try {
    return NextResponse.json({ success: true, ...(await stopStalledBuilds()) });
  } catch (error) {
    await reportError("debug.cleanup_thinking_failed", error, {
      service: "debug",
      operation: "cleanup_thinking",
    });
    return NextResponse.json(
      { success: false, error: "Cleanup failed" },
      { status: 500 },
    );
  }
}
