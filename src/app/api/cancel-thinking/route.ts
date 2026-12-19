import { NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { prisma } from "@/lib/db";
import { getProjectAccess } from "@/lib/project-access";
import { cleanupThinkingMessageWithError, ThinkingErrorType } from "@/lib/thinking-helpers";
import { inngest } from "@/inngest/client";
import { reportError } from "@/lib/logger";

/**
 * Cancel endpoint for active thinking operations
 * POST /api/cancel-thinking
 *
 * Allows users to cancel long-running thinking processes
 */
export async function POST(request: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json(
        { success: false, error: "Not authenticated" },
        { status: 401 }
      );
    }

    const body = await request.json();
    const { projectId } = body;

    if (typeof projectId !== "string" || !projectId) {
      return NextResponse.json(
        { success: false, error: "projectId is required" },
        { status: 400 }
      );
    }

    // Verify project exists and caller has EDITOR or OWNER access
    const access = await getProjectAccess(projectId, userId);

    if (!access || access.role === "VIEWER") {
      return NextResponse.json(
        { success: false, error: "Project not found" },
        { status: 404 }
      );
    }

    // Find the active thinking message for this project
    const thinkingMessage = await prisma.message.findFirst({
      where: {
        projectId,
        type: "THINKING"
      },
      orderBy: { createdAt: 'desc' }
    });

    if (!thinkingMessage) {
      return NextResponse.json({
        success: false,
        error: "No active thinking process found"
      }, { status: 404 });
    }

    // Send cancel event to Inngest to actually stop the running function
    await inngest.send({
      name: "code-agent/cancel",
      data: {
        projectId,
      },
    });

    // Cleanup the thinking message with cancelled error type
    await cleanupThinkingMessageWithError(
      thinkingMessage.id,
      projectId,
      ThinkingErrorType.CANCELLED
    );

    return NextResponse.json({
      success: true,
      message: "Thinking process cancelled successfully",
      messageId: thinkingMessage.id
    });
  } catch (error) {
    await reportError("thinking.cancel_failed", error, {
      service: "inngest",
      operation: "cancel_thinking",
    });
    return NextResponse.json(
      {
        success: false,
        error: "Failed to cancel build",
      },
      { status: 500 }
    );
  }
}
