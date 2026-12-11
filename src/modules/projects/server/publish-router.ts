import { randomBytes } from "node:crypto";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { prisma } from "@/lib/db";
import { decryptSecret, encryptSecret, isEnvEncryptionConfigured } from "@/lib/env-crypto";
import { getProjectEnv } from "@/lib/project-env";
import { requireProjectAccess } from "@/lib/project-access";
import { createTRPCRouter, protectedProcedure } from "@/trpc/init";
import {
    CUSTOM_DOMAIN_REGEX,
    GITHUB_REPO_NAME_REGEX,
    VERCEL_PROJECT_NAME_REGEX,
    addCustomDomainToVercel,
    commitFilesToGithubRepo,
    deployFilesToVercel,
    pullFilesFromGithubRepo,
    pushFilesToGithub,
    redactSecretTokens,
    syncEnvVarsToVercel,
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

function resolveAccessToken(
    inputToken: string | undefined,
    encryptedToken: string | null,
    providerLabel: string,
): string {
    const trimmed = inputToken?.trim();
    if (trimmed) return trimmed;

    if (encryptedToken) {
        try {
            const decrypted = decryptSecret(encryptedToken).trim();
            if (decrypted) return decrypted;
        } catch {
            throw new TRPCError({
                code: "BAD_REQUEST",
                message: `Saved ${providerLabel} token could not be decrypted. Enter a fresh token or disconnect and reconnect.`,
            });
        }
    }

    throw new TRPCError({
        code: "BAD_REQUEST",
        message: `A ${providerLabel} access token is required.`,
    });
}

function assertTokenEncryptionAvailableIfRequested(
    rememberToken: boolean,
    inputToken: string | undefined,
): void {
    if (rememberToken && inputToken?.trim() && !isEnvEncryptionConfigured()) {
        throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "Saving encrypted tokens requires NOVA_ENV_ENCRYPTION_KEY on the server.",
        });
    }
}

async function getProjectFragmentFiles(projectId: string, fragmentId: string) {
    const fragment = await prisma.fragment.findFirst({
        where: {
            id: fragmentId,
            message: {
                projectId,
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

    return extractFilesRecord(fragment.files);
}

export const publishRouter = createTRPCRouter({
    getSyncStatus: protectedProcedure
        .input(
            z.object({
                projectId: z.string().min(1, { message: "Project ID is required" }),
            }),
        )
        .query(async ({ input, ctx }) => {
            const { project } = await requireProjectAccess(
                input.projectId,
                ctx.auth.userId,
                "OWNER",
            );

            return {
                canRememberTokens: isEnvEncryptionConfigured(),
                github: {
                    connected: Boolean(project.githubRepoFullName),
                    repoFullName: project.githubRepoFullName ?? null,
                    branch: project.githubBranch ?? null,
                    lastCommitSha: project.githubLastCommitSha ?? null,
                    hasSavedToken: Boolean(project.githubTokenEnc),
                },
                vercel: {
                    connected: Boolean(project.vercelProjectName || project.vercelProjectId),
                    projectId: project.vercelProjectId ?? null,
                    projectName: project.vercelProjectName ?? null,
                    productionUrl: project.vercelProductionUrl ?? null,
                    customDomain: project.vercelCustomDomain ?? null,
                    hasSavedToken: Boolean(project.vercelTokenEnc),
                },
            };
        }),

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
            const { project } = await requireProjectAccess(
                input.projectId,
                ctx.auth.userId,
                "OWNER",
            );

            const files = await getProjectFragmentFiles(project.id, input.fragmentId);

            try {
                return await pushFilesToGithub({
                    token: input.token,
                    repoName: input.repoName,
                    isPrivate: input.isPrivate,
                    files,
                    description: project.name,
                });
            } catch (error) {
                const rawMessage =
                    error instanceof Error
                        ? error.message
                        : "Failed to push project to GitHub.";
                throw new TRPCError({
                    code: "BAD_REQUEST",
                    message: redactSecretTokens(rawMessage, [input.token]),
                });
            }
        }),

    syncPushGithub: protectedProcedure
        .input(
            z.object({
                projectId: z.string().min(1, { message: "Project ID is required" }),
                fragmentId: z.string().min(1, { message: "Fragment ID is required" }),
                commitMessage: z.string().trim().max(200).optional(),
                token: z.string().optional(),
                repoName: z
                    .string()
                    .trim()
                    .min(1, { message: "Repository name is required" })
                    .max(100, { message: "Repository name is too long" })
                    .regex(GITHUB_REPO_NAME_REGEX, {
                        message:
                            "Repository name may only contain letters, numbers, dots, underscores, and hyphens",
                    })
                    .optional(),
                isPrivate: z.boolean().default(true),
                rememberToken: z.boolean().default(false),
            }),
        )
        .mutation(async ({ input, ctx }) => {
            const { project } = await requireProjectAccess(
                input.projectId,
                ctx.auth.userId,
                "OWNER",
            );

            assertTokenEncryptionAvailableIfRequested(input.rememberToken, input.token);
            const token = resolveAccessToken(
                input.token,
                project.githubTokenEnc,
                "GitHub",
            );

            const files = await getProjectFragmentFiles(project.id, input.fragmentId);

            const linkedShortName = project.githubRepoFullName?.split("/")[1];
            const requestedRepoName = input.repoName?.trim();
            const useLinkedRepo =
                Boolean(project.githubRepoFullName) &&
                (!requestedRepoName || requestedRepoName === linkedShortName);

            if (!useLinkedRepo && !requestedRepoName) {
                throw new TRPCError({
                    code: "BAD_REQUEST",
                    message: "Repository name is required to create a new GitHub repository.",
                });
            }

            try {
                const result = useLinkedRepo
                    ? await commitFilesToGithubRepo({
                          token,
                          repoFullName: project.githubRepoFullName!,
                          branch: project.githubBranch || "main",
                          files,
                          message: input.commitMessage?.trim() || "Sync from Nova",
                      })
                    : await pushFilesToGithub({
                          token,
                          repoName: requestedRepoName!,
                          isPrivate: input.isPrivate,
                          files,
                          description: project.name,
                      });

                const encryptedToken =
                    input.rememberToken && input.token?.trim()
                        ? encryptSecret(input.token.trim())
                        : undefined;

                await prisma.project.update({
                    where: { id: project.id },
                    data: {
                        githubRepoFullName: result.repoFullName,
                        githubBranch: result.branch,
                        githubLastCommitSha: result.commitSha,
                        ...(encryptedToken ? { githubTokenEnc: encryptedToken } : {}),
                    },
                });

                return result;
            } catch (error) {
                const rawMessage =
                    error instanceof Error
                        ? error.message
                        : "Failed to sync project to GitHub.";
                throw new TRPCError({
                    code: "BAD_REQUEST",
                    message: redactSecretTokens(rawMessage, [token]),
                });
            }
        }),

    syncPullGithub: protectedProcedure
        .input(
            z.object({
                projectId: z.string().min(1, { message: "Project ID is required" }),
                token: z.string().optional(),
            }),
        )
        .mutation(async ({ input, ctx }) => {
            const { project } = await requireProjectAccess(
                input.projectId,
                ctx.auth.userId,
                "OWNER",
            );

            if (!project.githubRepoFullName) {
                throw new TRPCError({
                    code: "BAD_REQUEST",
                    message: "Connect a GitHub repository before pulling changes.",
                });
            }

            const token = resolveAccessToken(
                input.token,
                project.githubTokenEnc,
                "GitHub",
            );
            const branch = project.githubBranch || "main";

            let pulled: Awaited<ReturnType<typeof pullFilesFromGithubRepo>>;
            try {
                pulled = await pullFilesFromGithubRepo({
                    token,
                    repoFullName: project.githubRepoFullName,
                    branch,
                });
            } catch (error) {
                const rawMessage =
                    error instanceof Error
                        ? error.message
                        : "Failed to pull changes from GitHub.";
                throw new TRPCError({
                    code: "BAD_REQUEST",
                    message: redactSecretTokens(rawMessage, [token]),
                });
            }

            const fileCount = Object.keys(pulled.files).length;
            if (fileCount === 0) {
                throw new TRPCError({
                    code: "BAD_REQUEST",
                    message: "No syncable source files were found in the GitHub repository.",
                });
            }

            const latestFragment = await prisma.fragment.findFirst({
                where: { message: { projectId: project.id } },
                orderBy: { createdAt: "desc" },
                select: { sandboxUrl: true },
            });

            const shortSha = pulled.commitSha.slice(0, 7);

            const [, createdMessage] = await prisma.$transaction([
                prisma.project.update({
                    where: { id: project.id },
                    data: {
                        githubLastCommitSha: pulled.commitSha,
                        updatedAt: new Date(),
                    },
                }),
                prisma.message.create({
                    data: {
                        projectId: project.id,
                        role: "ASSISTANT",
                        type: "RESULT",
                        content: `Pulled latest changes from GitHub (${shortSha}).`,
                        fragment: {
                            create: {
                                title: `GitHub pull (${shortSha})`,
                                sandboxUrl: latestFragment?.sandboxUrl ?? "",
                                files: pulled.files,
                            },
                        },
                    },
                    include: {
                        fragment: {
                            select: { id: true },
                        },
                    },
                }),
            ]);

            return {
                fragmentId: createdMessage.fragment!.id,
                fileCount,
                skipped: pulled.skipped,
                commitSha: pulled.commitSha,
            };
        }),

    disconnectGithub: protectedProcedure
        .input(
            z.object({
                projectId: z.string().min(1, { message: "Project ID is required" }),
            }),
        )
        .mutation(async ({ input, ctx }) => {
            const { project } = await requireProjectAccess(
                input.projectId,
                ctx.auth.userId,
                "OWNER",
            );

            await prisma.project.update({
                where: { id: project.id },
                data: {
                    githubRepoFullName: null,
                    githubBranch: null,
                    githubLastCommitSha: null,
                    githubTokenEnc: null,
                },
            });

            return { disconnected: true };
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
            const { project } = await requireProjectAccess(
                input.projectId,
                ctx.auth.userId,
                "OWNER",
            );

            const files = await getProjectFragmentFiles(project.id, input.fragmentId);

            try {
                return await deployFilesToVercel({
                    token: input.token,
                    projectName: input.projectName,
                    files,
                });
            } catch (error) {
                const rawMessage =
                    error instanceof Error
                        ? error.message
                        : "Failed to deploy project to Vercel.";
                throw new TRPCError({
                    code: "BAD_REQUEST",
                    message: redactSecretTokens(rawMessage, [input.token]),
                });
            }
        }),

    syncDeployVercel: protectedProcedure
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
                    })
                    .optional(),
                token: z.string().optional(),
                syncSecrets: z.boolean().default(false),
                rememberToken: z.boolean().default(false),
            }),
        )
        .mutation(async ({ input, ctx }) => {
            const { project } = await requireProjectAccess(
                input.projectId,
                ctx.auth.userId,
                "OWNER",
            );

            assertTokenEncryptionAvailableIfRequested(input.rememberToken, input.token);
            const token = resolveAccessToken(
                input.token,
                project.vercelTokenEnc,
                "Vercel",
            );

            const targetProjectName =
                input.projectName?.trim().toLowerCase() || project.vercelProjectName;
            if (!targetProjectName) {
                throw new TRPCError({
                    code: "BAD_REQUEST",
                    message: "A Vercel project name is required.",
                });
            }

            const files = await getProjectFragmentFiles(project.id, input.fragmentId);
            const switchedProject =
                Boolean(project.vercelProjectName) &&
                project.vercelProjectName !== targetProjectName;

            const envVars = input.syncSecrets ? await getProjectEnv(project.id) : {};
            const hasEnvVars = Object.keys(envVars).length > 0;
            const secretValues = Object.values(envVars);

            let syncedSecrets = 0;
            let syncSecretsWarning: string | null = null;

            // If the Vercel project already exists, sync env vars before re-deploying
            // so the new deployment picks them up immediately.
            if (hasEnvVars && !switchedProject && project.vercelProjectId) {
                try {
                    const envRes = await syncEnvVarsToVercel({
                        token,
                        projectIdOrName: project.vercelProjectId,
                        envVars,
                    });
                    syncedSecrets = envRes.synced;
                } catch (error) {
                    const rawMessage =
                        error instanceof Error
                            ? error.message
                            : "Could not sync project secrets to Vercel.";
                    syncSecretsWarning = redactSecretTokens(rawMessage, [
                        token,
                        ...secretValues,
                    ]);
                }
            }

            let deployed: Awaited<ReturnType<typeof deployFilesToVercel>>;
            try {
                deployed = await deployFilesToVercel({
                    token,
                    projectName: targetProjectName,
                    files,
                });
            } catch (error) {
                const rawMessage =
                    error instanceof Error
                        ? error.message
                        : "Failed to deploy project to Vercel.";
                throw new TRPCError({
                    code: "BAD_REQUEST",
                    message: redactSecretTokens(rawMessage, [token]),
                });
            }

            const resolvedProjectId =
                deployed.projectId ??
                (switchedProject ? null : project.vercelProjectId);

            // For brand-new Vercel projects, sync env vars right after the project is created.
            if (hasEnvVars && (switchedProject || !project.vercelProjectId)) {
                try {
                    const envRes = await syncEnvVarsToVercel({
                        token,
                        projectIdOrName: resolvedProjectId || deployed.projectName,
                        envVars,
                    });
                    syncedSecrets = envRes.synced;
                } catch (error) {
                    const rawMessage =
                        error instanceof Error
                            ? error.message
                            : "Deployed, but could not sync project secrets to Vercel.";
                    syncSecretsWarning = redactSecretTokens(rawMessage, [
                        token,
                        ...secretValues,
                    ]);
                }
            }

            const encryptedToken =
                input.rememberToken && input.token?.trim()
                    ? encryptSecret(input.token.trim())
                    : undefined;

            await prisma.project.update({
                where: { id: project.id },
                data: {
                    vercelProjectId: resolvedProjectId,
                    vercelProjectName: deployed.projectName,
                    vercelProductionUrl: deployed.url,
                    ...(switchedProject ? { vercelCustomDomain: null } : {}),
                    ...(encryptedToken ? { vercelTokenEnc: encryptedToken } : {}),
                },
            });

            return {
                url: deployed.url,
                projectId: resolvedProjectId,
                projectName: deployed.projectName,
                syncedSecrets,
                syncSecretsWarning,
            };
        }),

    setCustomDomain: protectedProcedure
        .input(
            z.object({
                projectId: z.string().min(1, { message: "Project ID is required" }),
                domain: z
                    .string()
                    .trim()
                    .toLowerCase()
                    .min(1, { message: "Domain is required" })
                    .max(253, { message: "Domain name is too long" })
                    .regex(CUSTOM_DOMAIN_REGEX, {
                        message:
                            "Enter a valid domain name such as app.example.com without protocol or path",
                    }),
                token: z.string().optional(),
            }),
        )
        .mutation(async ({ input, ctx }) => {
            const { project } = await requireProjectAccess(
                input.projectId,
                ctx.auth.userId,
                "OWNER",
            );

            const projectIdOrName = project.vercelProjectId || project.vercelProjectName;
            if (!projectIdOrName) {
                throw new TRPCError({
                    code: "BAD_REQUEST",
                    message: "Deploy this project to Vercel before adding a custom domain.",
                });
            }

            const token = resolveAccessToken(
                input.token,
                project.vercelTokenEnc,
                "Vercel",
            );

            try {
                const result = await addCustomDomainToVercel({
                    token,
                    projectIdOrName,
                    domain: input.domain,
                });

                await prisma.project.update({
                    where: { id: project.id },
                    data: {
                        vercelCustomDomain: result.domain,
                    },
                });

                return result;
            } catch (error) {
                const rawMessage =
                    error instanceof Error
                        ? error.message
                        : "Failed to configure custom domain on Vercel.";
                throw new TRPCError({
                    code: "BAD_REQUEST",
                    message: redactSecretTokens(rawMessage, [token]),
                });
            }
        }),

    disconnectVercel: protectedProcedure
        .input(
            z.object({
                projectId: z.string().min(1, { message: "Project ID is required" }),
            }),
        )
        .mutation(async ({ input, ctx }) => {
            const { project } = await requireProjectAccess(
                input.projectId,
                ctx.auth.userId,
                "OWNER",
            );

            await prisma.project.update({
                where: { id: project.id },
                data: {
                    vercelProjectId: null,
                    vercelProjectName: null,
                    vercelProductionUrl: null,
                    vercelCustomDomain: null,
                    vercelTokenEnc: null,
                },
            });

            return { disconnected: true };
        }),

    toggleShare: protectedProcedure
        .input(
            z.object({
                projectId: z.string().min(1, { message: "Project ID is required" }),
                isPublic: z.boolean(),
            }),
        )
        .mutation(async ({ input, ctx }) => {
            const { project } = await requireProjectAccess(
                input.projectId,
                ctx.auth.userId,
                "OWNER",
            );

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
