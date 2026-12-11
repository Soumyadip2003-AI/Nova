import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { AcceptInviteClient } from "./accept-invite-client";

export const dynamic = "force-dynamic";

interface InvitePageProps {
    params: Promise<{ token: string }>;
}

export default async function InvitePage({ params }: InvitePageProps) {
    const { token } = await params;
    const { userId } = await auth();
    if (!userId) {
        redirect(`/sign-in?redirect_url=${encodeURIComponent(`/invite/${token}`)}`);
    }

    const invite = await prisma.projectInvite.findUnique({
        where: { token },
        select: {
            role: true,
            expiresAt: true,
            acceptedAt: true,
            project: {
                select: { id: true, name: true, userId: true },
            },
        },
    });

    const status = !invite
        ? "not_found"
        : invite.project.userId === userId
          ? "already_owner"
          : invite.acceptedAt
            ? "accepted"
            : invite.expiresAt <= new Date()
              ? "expired"
              : "valid";

    return (
        <AcceptInviteClient
            token={token}
            projectId={invite?.project.id ?? null}
            projectName={invite?.project.name ?? null}
            role={invite?.role ?? null}
            status={status}
        />
    );
}
