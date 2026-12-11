import { EFFORTS } from "@/lib/models";
import { attachmentProblem, attachmentsSchema } from "@/lib/attachments";
import { inngest } from "@/inngest/client";
import { prisma } from "@/lib/db";
import { protectedProcedure, createTRPCRouter } from "@/trpc/init";
import { z } from "zod"
import { TRPCError } from "@trpc/server";

export const projectsRouter = createTRPCRouter({
    getMany: protectedProcedure
        .query(async ({ctx}) => {
            const projects = await prisma.project.findMany({
                where:{
                    userId: ctx.auth.userId,
                },
                orderBy: {
                    updatedAt: "desc",
                },
                include: {
                    messages: {
                        take: 1,
                        orderBy: {
                            createdAt: "desc",
                        },
                        where: {
                            role: "USER",
                        },
                    },
                },
            });
            return projects;
        }),
    getOne: protectedProcedure
     .input(z.object({
        id:z.string().min(1, { message: " ID is required" }),
     }))
     .query(async ({input,ctx}) => {
            const existingProject = await prisma.project.findUnique({
                where:{
                    id:input.id,
                    userId: ctx.auth.userId,
                },
            });
            if(!existingProject){
                throw new TRPCError({
                    code: "NOT_FOUND",
                    message: "Project not found",
                });
            }
            return existingProject;
        }),
    create: protectedProcedure
        .input(
            z.object({
                value: z.string()
                .min(1, { message: "Value is required" })
                .max(10000, { message: "Value is too long" }),
                model: z.string().optional(),
                effort: z.enum(EFFORTS).optional(),
                attachments: attachmentsSchema.optional(),
            }),
        )
        .mutation(async ({ input ,ctx}) => {
            // Check if user has credits (but don't consume yet - will consume after successful generation)
            const { getUsageStatus } = await import("@/lib/usage");
            const { isModelAvailable, getDefaultModel } = await import("@/lib/models");
            const { isProviderConfigured } = await import("@/lib/providers");
            const usageStatus = await getUsageStatus();

            // Out of credits, or this user already has the most builds running at once.
            const { buildBlockReason } = await import("@/lib/usage");
            const blocked = await buildBlockReason(ctx.auth.userId, usageStatus);
            if (blocked) throw new TRPCError(blocked);

            // Validate and determine model based on user plan
            const isPro = usageStatus.plan === "PRO";
            const attachments = input.attachments ?? [];
            const attachmentIssue = attachmentProblem(attachments, ctx.auth.userId, isPro ? "PRO" : "FREE");
            if (attachmentIssue) throw new TRPCError({ code: "BAD_REQUEST", message: attachmentIssue });
            let selectedModel = input.model;
            if (!selectedModel || !(isModelAvailable(selectedModel, isPro) && isProviderConfigured(selectedModel))) {
                selectedModel = getDefaultModel(isPro);
            }

            // Use first 50 characters of user message as project name
            const projectName = input.value.length > 50
                ? input.value.substring(0, 50) + "..."
                : input.value;

            const createdProject = await prisma.project.create({
                data: {
                    userId:ctx.auth.userId,
                    name: projectName,
                    model: selectedModel,
                    messages: {
                        create: {
                            content: input.value,
                            role: "USER",
                            type: "RESULT",
                            ...(attachments.length ? { attachments } : {}),
                        },
                    },
                },
            });

            try {
                await inngest.send({
                    name: "code-agent/run",
                    data: {
                        value: input.value,
                        projectId: createdProject.id,
                        userId: ctx.auth.userId,
                        model: selectedModel,
                        effort: input.effort,
                        attachments,
                    }
                });
            } catch (error) {
                // Without the event no build ever starts: remove the empty
                // project and tell the user, instead of leaving it stuck.
                console.error("Failed to send Inngest event:", error);
                await prisma.project.delete({ where: { id: createdProject.id } });
                throw new TRPCError({
                    code: "INTERNAL_SERVER_ERROR",
                    message: "Nova could not start this build. Please try again.",
                });
            }

            return createdProject;

        }),
    remove: protectedProcedure
        .input(
            z.object({
                id: z.string().min(1, { message: "ID is required" }),
            }),
        )
        .mutation(async ({ input ,ctx}) => {
            const existingProject = await prisma.project.findUnique({
                where: {
                    userId: ctx.auth.userId,
                    id: input.id,
                },
            });

            if (!existingProject) {
                throw new TRPCError({
                    code: "NOT_FOUND",
                    message: "Project not found",
                });
            }

            const { projectUploadPathnames, deleteUploads } = await import("@/lib/project-files");
            const uploads = await projectUploadPathnames(input.id);

            await prisma.project.delete({
                where: {
                    id: input.id,
                    userId: ctx.auth.userId,
                },
            });

            // The project's uploaded references go with it (Privacy Policy, section 4).
            await deleteUploads(uploads).catch((error) => console.error("Could not delete project uploads:", error));

            return { success: true };
        }),
    // Previews run in sandboxes that stop after a few minutes. These let the
    // workspace notice a stopped preview and start it again from the saved
    // code, without a new build and without using a credit.
    previewAlive: protectedProcedure
        .input(z.object({ fragmentId: z.string().min(1) }))
        .query(async ({ input, ctx }) => {
            const fragment = await prisma.fragment.findFirst({
                where: { id: input.fragmentId, message: { project: { userId: ctx.auth.userId } } },
                select: { sandboxUrl: true },
            });
            if (!fragment) throw new TRPCError({ code: "NOT_FOUND", message: "Version not found" });
            const { isPreviewAlive } = await import("@/lib/preview");
            return { alive: await isPreviewAlive(fragment.sandboxUrl) };
        }),
    restartPreview: protectedProcedure
        .input(z.object({ fragmentId: z.string().min(1) }))
        .mutation(async ({ input, ctx }) => {
            const fragment = await prisma.fragment.findFirst({
                where: { id: input.fragmentId, message: { project: { userId: ctx.auth.userId } } },
                include: { message: { select: { projectId: true } } },
            });
            if (!fragment) throw new TRPCError({ code: "NOT_FOUND", message: "Version not found" });

            const { isPreviewAlive, startPreview } = await import("@/lib/preview");
            // Already running (or restarted a moment ago): reuse it instead of
            // starting another paid sandbox.
            if (await isPreviewAlive(fragment.sandboxUrl)) return fragment;

            const { getUsageStatus } = await import("@/lib/usage");
            const isPro = (await getUsageStatus()).plan === "PRO";
            const sandboxUrl = await startPreview(
                fragment.files as Record<string, string>,
                isPro,
                fragment.message.projectId,
                fragment.dbSnapshotPath,
            );
            return prisma.fragment.update({ where: { id: fragment.id }, data: { sandboxUrl } });
        }),
    updateModel: protectedProcedure
        .input(
            z.object({
                id: z.string().min(1, { message: "ID is required" }),
                model: z.string().min(1, { message: "Model is required" }),
            }),
        )
        .mutation(async ({ input, ctx }) => {
            const { isModelAvailable } = await import("@/lib/models");
            const { isProviderConfigured } = await import("@/lib/providers");
            const { getUsageStatus } = await import("@/lib/usage");

            // Verify project ownership
            const existingProject = await prisma.project.findUnique({
                where: {
                    id: input.id,
                    userId: ctx.auth.userId,
                },
            });

            if (!existingProject) {
                throw new TRPCError({
                    code: "NOT_FOUND",
                    message: "Project not found",
                });
            }

            // Validate model based on user plan
            const usageStatus = await getUsageStatus();
            const isPro = usageStatus.plan === "PRO";

            if (!(isModelAvailable(input.model, isPro) && isProviderConfigured(input.model))) {
                throw new TRPCError({
                    code: isModelAvailable(input.model, isPro) ? "BAD_REQUEST" : "FORBIDDEN",
                    message: isModelAvailable(input.model, isPro)
                        ? "This model provider is not configured on the server"
                        : "This model requires a Pro subscription",
                });
            }

            const updatedProject = await prisma.project.update({
                where: { id: input.id },
                data: { model: input.model },
            });

            return updatedProject;
        }),
    rename: protectedProcedure
        .input(
            z.object({
                id: z.string().min(1, { message: "ID is required" }),
                name: z.string().trim().min(1, { message: "Name is required" }).max(80, { message: "Name is too long" }),
            }),
        )
        .mutation(async ({ input, ctx }) => {
            const existing = await prisma.project.findUnique({
                where: { id: input.id, userId: ctx.auth.userId },
                select: { id: true },
            });
            if (!existing) {
                throw new TRPCError({ code: "NOT_FOUND", message: "Project not found" });
            }
            return prisma.project.update({
                where: { id: input.id },
                data: { name: input.name },
            });
        }),
    duplicate: protectedProcedure
        .input(z.object({ id: z.string().min(1, { message: "ID is required" }) }))
        .mutation(async ({ input, ctx }) => {
            const existing = await prisma.project.findUnique({
                where: { id: input.id, userId: ctx.auth.userId },
                select: { id: true, name: true, model: true },
            });
            if (!existing) {
                throw new TRPCError({ code: "NOT_FOUND", message: "Project not found" });
            }

            const latestFragment = await prisma.fragment.findFirst({
                where: { message: { projectId: existing.id } },
                orderBy: { createdAt: "desc" },
            });

            const base = existing.name.replace(/\s*\(copy\)$/, "").trim();
            const copyName = `${base.slice(0, 72)} (copy)`;

            return prisma.project.create({
                data: {
                    userId: ctx.auth.userId,
                    name: copyName,
                    model: existing.model,
                    ...(latestFragment
                        ? {
                              messages: {
                                  create: {
                                      role: "ASSISTANT",
                                      type: "RESULT",
                                      content: `Duplicated from ${existing.name}.`,
                                      fragment: {
                                          create: {
                                              title: latestFragment.title,
                                              sandboxUrl: latestFragment.sandboxUrl,
                                              files: latestFragment.files as object,
                                          },
                                      },
                                  },
                              },
                          }
                        : {}),
                },
            });
        }),
    restoreVersion: protectedProcedure
        .input(
            z.object({
                projectId: z.string().min(1),
                fragmentId: z.string().min(1),
            }),
        )
        .mutation(async ({ input, ctx }) => {
            const source = await prisma.fragment.findFirst({
                where: {
                    id: input.fragmentId,
                    message: {
                        projectId: input.projectId,
                        project: { userId: ctx.auth.userId },
                    },
                },
            });
            if (!source) {
                throw new TRPCError({ code: "NOT_FOUND", message: "Version not found" });
            }

            const [, restored] = await prisma.$transaction([
                prisma.project.update({
                    where: { id: input.projectId },
                    data: { updatedAt: new Date() },
                }),
                prisma.message.create({
                    data: {
                        projectId: input.projectId,
                        role: "ASSISTANT",
                        type: "RESULT",
                        content: `Restored version "${source.title}". Subsequent prompts will build on this snapshot.`,
                        fragment: {
                            create: {
                                title: source.title,
                                sandboxUrl: source.sandboxUrl,
                                files: source.files as object,
                            },
                        },
                    },
                    include: { fragment: true },
                }),
            ]);

            return restored;
        }),
});