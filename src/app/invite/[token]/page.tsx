import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { AcceptInviteClient } from "./accept-invite-client";

export const dynamic = "force-dynamic";

interface InvitePageProps {
    params: Promise<{ token: string }>;
}

export default async function InvitePage({ params }: InvitePageProps) {
    const { userId } = await auth();
    if (!userId) {
        redirect("/sign-in");
    }

    const { token } = await params;

    const invite = await prisma.projectInvite.findUnique({
        where: { token },
        select: {
            role: true,
            project: {
                select: { name: true },
            },
        },
    });

    return (
        <AcceptInviteClient
            token={token}
            projectName={invite?.project.name ?? null}
            role={invite?.role ?? null}
        />
    );
}
