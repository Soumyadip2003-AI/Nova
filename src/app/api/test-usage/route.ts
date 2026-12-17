import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { isDebugRouteEnabled } from "@/lib/debug-guard";
import { reportError } from "@/lib/logger";

export async function GET() {
    try {
        if (!isDebugRouteEnabled()) {
            return NextResponse.json({ error: "Not found" }, { status: 404 });
        }

        const { userId } = await auth();

        if (!userId) {
            return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
        }

        // Test 1: Direct database query
        const usage = await prisma.usage.findUnique({
            where: { key: userId },
        });

        // Test 2: Check if user exists
        const allUsage = await prisma.usage.findMany({
            take: 5,
        });

        return NextResponse.json({
            success: true,
            userId,
            userUsage: usage,
            sampleRecords: allUsage,
            message: "Database connection working"
        });
    } catch (error) {
        await reportError("debug.test_usage_failed", error, { service: "debug", operation: "test_usage" });
        return NextResponse.json({
            success: false,
            error: "Database check failed",
        }, { status: 500 });
    }
}
