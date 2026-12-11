import { randomBytes } from "node:crypto";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { prisma } from "@/lib/db";
import { createTRPCRouter, protectedProcedure } from "@/trpc/init";
import {
    GITHUB_REPO_NAME_REGEX,
    VERCEL_PROJECT_NAME_REGEX,
    deployFilesToVercel,
    pushFilesToGithub,
} from "@/lib/publish";

function toShareSlugBase(name: string): string {
    const base = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40)
        .replace(/-+$/g, "");
    return base || "project";
}

function generateShareSlug(projectName: string): string {
    const suffix = randomBytes(3).toString("hex");
    return `${toShareSlugBase(projectName)}-${suffix}`;
}

function extractFilesRecord(rawFiles: unknown): Record<string, string> {
    if (!rawFiles || typeof rawFiles !== "object" || Array.isArray(rawFiles)) {
        throw new TRPCError({
            code: "BAD_REQUEST",
            message: "This version does not contain any files to publish.",
        });
    }

    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(rawFiles as Record<string, unknown>)) {
        if (typeof value === "string") {
            result[key] = value;
        }
    }

    if (Object.keys(result).length === 0) {
        throw new TRPCError({
            code: "BAD_REQUEST",
            message: "This version does not contain any files to publish.",
        });
    }

    return result;
}

export const publishRouter = createTRPCRouter({
    pushToGithub: protectedProcedure
        .input(
            z.object({
                projectId: z.string().min(1, { message: "Project ID is required" }),
                fragmentId: z.string().min(1, { message: "Fragment ID is required" }),
                repoName: z
                    .string()
                    .trim()
                    .min(1, { message: "Repository name is required" })
                    .max(100, { message: "Repository name is too long" })
                    .regex(GITHUB_REPO_NAME_REGEX, {
                        message:
                            "Repository name may only contain letters, numbers, dots, underscores, and hyphens",
                    }),
                isPrivate: z.boolean().default(true),
                token: z.string().min(1, { message: "GitHub token is required" }),
            }),
        )
        .mutation(async ({ input, ctx }) => {
            const project = await prisma.project.findFirst({
                where: {
                    id: input.projectId,
                    userId: ctx.auth.userId,
                },
                select: {
                    id: true,
                    name: true,
                },
            });

            if (!project) {
                throw new TRPCError({
                    code: "NOT_FOUND",
                    message: "Project not found",
                });
            }

            const fragment = await prisma.fragment.findFirst({
                where: {
                    id: input.fragmentId,
                    message: {
                        projectId: project.id,
                    },
                },
                select: {
                    id: true,
                    files: true,
                },
            });

            if (!fragment) {
                throw new TRPCError({
                    code: "NOT_FOUND",
                    message: "Version not found",
                });
            }

            const files = extractFilesRecord(fragment.files);

            try {
                return await pushFilesToGithub({
                    token: input.token,
                    repoName: input.repoName,
                    isPrivate: input.isPrivate,
                    files,
                    description: project.name,
                });
            } catch (error) {
                throw new TRPCError({
                    code: "BAD_REQUEST",
                    message:
                        error instanceof Error
                            ? error.message
                            : "Failed to push project to GitHub.",
                });
            }
        }),

    deployToVercel: protectedProcedure
        .input(
            z.object({
                projectId: z.string().min(1, { message: "Project ID is required" }),
                fragmentId: z.string().min(1, { message: "Fragment ID is required" }),
                projectName: z
                    .string()
                    .trim()
                    .min(1, { message: "Project name is required" })
                    .max(100, { message: "Project name is too long" })
                    .regex(VERCEL_PROJECT_NAME_REGEX, {
                        message:
                            "Project name must be lowercase letters, numbers, and hyphens",
                    }),
                token: z.string().min(1, { message: "Vercel token is required" }),
            }),
        )
        .mutation(async ({ input, ctx }) => {
            const project = await prisma.project.findFirst({
                where: {
                    id: input.projectId,
                    userId: ctx.auth.userId,
                },
                select: {
                    id: true,
                },
            });

            if (!project) {
                throw new TRPCError({
                    code: "NOT_FOUND",
                    message: "Project not found",
                });
            }

            const fragment = await prisma.fragment.findFirst({
                where: {
                    id: input.fragmentId,
                    message: {
                        projectId: project.id,
                    },
                },
                select: {
                    id: true,
                    files: true,
                },
            });

            if (!fragment) {
                throw new TRPCError({
                    code: "NOT_FOUND",
                    message: "Version not found",
                });
            }

            const files = extractFilesRecord(fragment.files);

            try {
                return await deployFilesToVercel({
                    token: input.token,
                    projectName: input.projectName,
                    files,
                });
            } catch (error) {
                throw new TRPCError({
                    code: "BAD_REQUEST",
                    message:
                        error instanceof Error
                            ? error.message
                            : "Failed to deploy project to Vercel.",
                });
            }
        }),

    toggleShare: protectedProcedure
        .input(
            z.object({
                projectId: z.string().min(1, { message: "Project ID is required" }),
                isPublic: z.boolean(),
            }),
        )
        .mutation(async ({ input, ctx }) => {
            const project = await prisma.project.findFirst({
                where: {
                    id: input.projectId,
                    userId: ctx.auth.userId,
                },
                select: {
                    id: true,
                    name: true,
                    shareSlug: true,
                },
            });

            if (!project) {
                throw new TRPCError({
                    code: "NOT_FOUND",
                    message: "Project not found",
                });
            }

            const nextSlug =
                input.isPublic && !project.shareSlug
                    ? generateShareSlug(project.name)
                    : project.shareSlug;

            const updated = await prisma.project.update({
                where: { id: project.id },
                data: {
                    isPublic: input.isPublic,
                    ...(nextSlug && nextSlug !== project.shareSlug
                        ? { shareSlug: nextSlug }
                        : {}),
                },
                select: {
                    isPublic: true,
                    shareSlug: true,
                },
            });

            return {
                isPublic: updated.isPublic,
                shareSlug: updated.shareSlug,
            };
        }),
});
