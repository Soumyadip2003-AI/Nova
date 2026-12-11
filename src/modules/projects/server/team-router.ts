import { randomBytes } from "node:crypto";
import { clerkClient } from "@clerk/nextjs/server";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireProjectAccess } from "@/lib/project-access";
import { SITE } from "@/lib/site";
import { createTRPCRouter, protectedProcedure } from "@/trpc/init";

const projectRoleSchema = z.enum(["EDITOR", "VIEWER"]);
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

type ClerkUserSummary = {
    name: string | null;
    email: string | null;
};

async function resolveClerkUsers(userIds: string[]): Promise<Map<string, ClerkUserSummary>> {
    const uniqueIds = [...new Set(userIds.filter(Boolean))];
    const map = new Map<string, ClerkUserSummary>();
    if (uniqueIds.length === 0) return map;

    const client = await clerkClient();
    for (let i = 0; i < uniqueIds.length; i += 100) {
        const chunk = uniqueIds.slice(i, i + 100);
        const { data } = await client.users.getUserList({
            userId: chunk,
            limit: chunk.length,
        });
        for (const user of data) {
            const fullName =
                user.fullName ||
                [user.firstName, user.lastName].filter(Boolean).join(" ") ||
                user.username ||
                null;
            const email =
                user.primaryEmailAddress?.emailAddress ??
                user.emailAddresses[0]?.emailAddress ??
                null;
            map.set(user.id, { name: fullName, email });
        }
    }
    return map;
}

export const teamRouter = createTRPCRouter({
    list: protectedProcedure
        .input(z.object({ projectId: z.string().min(1) }))
        .query(async ({ input, ctx }) => {
            const { project, role } = await requireProjectAccess(
                input.projectId,
                ctx.auth.userId,
                "VIEWER",
            );

            const [members, invites] = await Promise.all([
                prisma.projectMember.findMany({
                    where: { projectId: input.projectId },
                    orderBy: { createdAt: "asc" },
                }),
                role === "OWNER"
                    ? prisma.projectInvite.findMany({
                          where: {
                              projectId: input.projectId,
                              acceptedAt: null,
                              expiresAt: { gt: new Date() },
                          },
                          orderBy: { createdAt: "desc" },
                      })
                    : Promise.resolve([]),
            ]);

            const userMap = await resolveClerkUsers([
                project.userId,
                ...members.map((m) => m.userId),
            ]);

            const ownerInfo = userMap.get(project.userId);

            return {
                role,
                currentUserId: ctx.auth.userId,
                owner: {
                    userId: project.userId,
                    name: ownerInfo?.name ?? null,
                    email: ownerInfo?.email ?? null,
                },
                members: members.map((member) => {
                    const info = userMap.get(member.userId);
                    return {
                        id: member.id,
                        userId: member.userId,
                        role: member.role,
                        name: info?.name ?? null,
                        email: info?.email ?? null,
                        createdAt: member.createdAt,
                    };
                }),
                invites: invites.map((invite) => ({
                    id: invite.id,
                    email: invite.email,
                    role: invite.role,
                    expiresAt: invite.expiresAt,
                    createdAt: invite.createdAt,
                    url: `${SITE.url}/invite/${invite.token}`,
                })),
            };
        }),

    invite: protectedProcedure
        .input(
            z.object({
                projectId: z.string().min(1),
                email: z.string().trim().email({ message: "Enter a valid email address" }),
                role: projectRoleSchema,
            }),
        )
        .mutation(async ({ input, ctx }) => {
            const { project } = await requireProjectAccess(
                input.projectId,
                ctx.auth.userId,
                "OWNER",
            );

            const token = randomBytes(24).toString("base64url");
            const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
            const email = input.email.trim().toLowerCase();

            const created = await prisma.projectInvite.create({
                data: {
                    projectId: project.id,
                    email,
                    role: input.role,
                    token,
                    invitedBy: ctx.auth.userId,
                    expiresAt,
                },
            });

            return {
                id: created.id,
                email: created.email,
                role: created.role,
                expiresAt: created.expiresAt,
                url: `${SITE.url}/invite/${token}`,
            };
        }),

    revokeInvite: protectedProcedure
        .input(z.object({ inviteId: z.string().min(1) }))
        .mutation(async ({ input, ctx }) => {
            const invite = await prisma.projectInvite.findUnique({
                where: { id: input.inviteId },
                select: { id: true, projectId: true },
            });

            if (!invite) {
                throw new TRPCError({ code: "NOT_FOUND", message: "Invite not found" });
            }

            await requireProjectAccess(invite.projectId, ctx.auth.userId, "OWNER");

            await prisma.projectInvite.delete({ where: { id: invite.id } });
            return { success: true };
        }),

    updateRole: protectedProcedure
        .input(
            z.object({
                projectId: z.string().min(1),
                memberId: z.string().min(1),
                role: projectRoleSchema,
            }),
        )
        .mutation(async ({ input, ctx }) => {
            await requireProjectAccess(input.projectId, ctx.auth.userId, "OWNER");

            const member = await prisma.projectMember.findFirst({
                where: { id: input.memberId, projectId: input.projectId },
            });

            if (!member) {
                throw new TRPCError({ code: "NOT_FOUND", message: "Member not found" });
            }

            return prisma.projectMember.update({
                where: { id: member.id },
                data: { role: input.role },
            });
        }),

    removeMember: protectedProcedure
        .input(
            z.object({
                projectId: z.string().min(1),
                memberId: z.string().min(1),
            }),
        )
        .mutation(async ({ input, ctx }) => {
            const { role } = await requireProjectAccess(
                input.projectId,
                ctx.auth.userId,
                "VIEWER",
            );

            const member = await prisma.projectMember.findFirst({
                where: { id: input.memberId, projectId: input.projectId },
            });

            if (!member) {
                throw new TRPCError({ code: "NOT_FOUND", message: "Member not found" });
            }

            if (role !== "OWNER" && member.userId !== ctx.auth.userId) {
                throw new TRPCError({
                    code: "FORBIDDEN",
                    message: "Only the project owner can remove other members",
                });
            }

            await prisma.projectMember.delete({ where: { id: member.id } });
            return { success: true };
        }),

    acceptInvite: protectedProcedure
        .input(z.object({ token: z.string().min(1) }))
        .mutation(async ({ input, ctx }) => {
            const invite = await prisma.projectInvite.findUnique({
                where: { token: input.token },
                include: {
                    project: {
                        select: { id: true, userId: true },
                    },
                },
            });

            if (!invite) {
                throw new TRPCError({ code: "NOT_FOUND", message: "Invite not found" });
            }

            if (invite.acceptedAt) {
                throw new TRPCError({
                    code: "BAD_REQUEST",
                    message: "This invite has already been accepted",
                });
            }

            if (invite.expiresAt <= new Date()) {
                throw new TRPCError({
                    code: "BAD_REQUEST",
                    message: "This invite has expired",
                });
            }

            if (invite.project.userId === ctx.auth.userId) {
                throw new TRPCError({
                    code: "BAD_REQUEST",
                    message: "You are already the owner of this project",
                });
            }

            const user = await (await clerkClient()).users.getUser(ctx.auth.userId);
            const expectedEmail = invite.email.trim().toLowerCase();
            const hasMatchingEmail = user.emailAddresses.some(
                (addr) => addr.emailAddress.trim().toLowerCase() === expectedEmail,
            );

            if (!hasMatchingEmail) {
                throw new TRPCError({
                    code: "FORBIDDEN",
                    message: "This invite was sent to a different email address",
                });
            }

            await prisma.$transaction(async (tx) => {
                const claimed = await tx.projectInvite.updateMany({
                    where: { id: invite.id, acceptedAt: null },
                    data: { acceptedAt: new Date() },
                });
                if (claimed.count === 0) {
                    throw new TRPCError({
                        code: "BAD_REQUEST",
                        message: "This invite has already been accepted",
                    });
                }

                await tx.projectMember.upsert({
                    where: {
                        projectId_userId: {
                            projectId: invite.projectId,
                            userId: ctx.auth.userId,
                        },
                    },
                    update: { role: invite.role },
                    create: {
                        projectId: invite.projectId,
                        userId: ctx.auth.userId,
                        role: invite.role,
                    },
                });
            });

            return { projectId: invite.projectId };
        }),
});
