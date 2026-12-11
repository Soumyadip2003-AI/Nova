import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { prisma } from "@/lib/db";
import { isEnvEncryptionConfigured } from "@/lib/env-crypto";
import { requireProjectAccess } from "@/lib/project-access";
import { redactSecretTokens } from "@/lib/publish-helpers";
import {
    MANAGED_BACKEND_SECRET_KEYS,
    connectSupabaseBackend,
    deleteNeonDatabase,
    deleteProjectSecrets,
    ensureAuthSecret,
    isNeonProvisioningConfigured,
    provisionNeonDatabase,
} from "@/lib/managed-backend";
import { createTRPCRouter, protectedProcedure } from "@/trpc/init";

async function getBackendStatusPayload(project: {
    id: string;
    backendMode: "SQLITE" | "NEON_POSTGRES" | "SUPABASE";
    authEnabled: boolean;
    managedDbRef: string | null;
}) {
    const envRows = await prisma.projectEnvVar.findMany({
        where: { projectId: project.id },
        orderBy: { key: "asc" },
        select: { key: true },
    });

    return {
        backendMode: project.backendMode,
        authEnabled: project.authEnabled,
        managedDbRef: project.managedDbRef,
        neonProvisioningAvailable: isNeonProvisioningConfigured(),
        encryptionConfigured: isEnvEncryptionConfigured(),
        configuredKeys: envRows.map((row) => row.key),
    };
}

export const backendRouter = createTRPCRouter({
    getStatus: protectedProcedure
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

            return getBackendStatusPayload(project);
        }),

    provisionNeon: protectedProcedure
        .input(
            z.object({
                projectId: z.string().min(1, { message: "Project ID is required" }),
                enableAuth: z.boolean().optional(),
            }),
        )
        .mutation(async ({ input, ctx }) => {
            const { project } = await requireProjectAccess(
                input.projectId,
                ctx.auth.userId,
                "OWNER",
            );

            if (!isNeonProvisioningConfigured()) {
                throw new TRPCError({
                    code: "PRECONDITION_FAILED",
                    message:
                        "Add NEON_API_KEY in your Vercel environment variables to enable 1-click Neon Postgres provisioning.",
                });
            }

            if (!isEnvEncryptionConfigured()) {
                throw new TRPCError({
                    code: "PRECONDITION_FAILED",
                    message:
                        "NOVA_ENV_ENCRYPTION_KEY is required on the server to encrypt backend credentials.",
                });
            }

            let provisioned: { providerRef: string; host: string };
            try {
                provisioned = await provisionNeonDatabase(project.id, project.name);
            } catch (error) {
                const rawMessage =
                    error instanceof Error
                        ? error.message
                        : "Failed to provision Neon Postgres database.";
                throw new TRPCError({
                    code: "BAD_REQUEST",
                    message: redactSecretTokens(rawMessage, [
                        process.env.NEON_API_KEY ?? "",
                    ]),
                });
            }

            await deleteProjectSecrets(project.id, [
                "NEXT_PUBLIC_SUPABASE_URL",
                "NEXT_PUBLIC_SUPABASE_ANON_KEY",
                "SUPABASE_SERVICE_ROLE_KEY",
            ]);

            if (
                project.backendMode === "NEON_POSTGRES" &&
                project.managedDbRef &&
                project.managedDbRef !== provisioned.providerRef
            ) {
                await deleteNeonDatabase(project.managedDbRef);
            }

            const nextAuthEnabled = input.enableAuth ?? project.authEnabled;
            if (nextAuthEnabled) {
                await ensureAuthSecret(project.id);
            }

            const updated = await prisma.project.update({
                where: { id: project.id },
                data: {
                    backendMode: "NEON_POSTGRES",
                    managedDbRef: provisioned.providerRef,
                    authEnabled: nextAuthEnabled,
                },
            });

            return getBackendStatusPayload(updated);
        }),

    connectSupabase: protectedProcedure
        .input(
            z.object({
                projectId: z.string().min(1, { message: "Project ID is required" }),
                supabaseUrl: z
                    .string()
                    .trim()
                    .min(1, { message: "Supabase Project URL is required" }),
                anonKey: z
                    .string()
                    .trim()
                    .min(1, { message: "Supabase Anon Key is required" }),
                serviceRoleKey: z.string().trim().optional(),
                databaseUrl: z.string().trim().optional(),
                enableAuth: z.boolean().optional(),
            }),
        )
        .mutation(async ({ input, ctx }) => {
            const { project } = await requireProjectAccess(
                input.projectId,
                ctx.auth.userId,
                "OWNER",
            );

            if (!isEnvEncryptionConfigured()) {
                throw new TRPCError({
                    code: "PRECONDITION_FAILED",
                    message:
                        "NOVA_ENV_ENCRYPTION_KEY is required on the server to encrypt Supabase credentials.",
                });
            }

            const serviceRoleKey = input.serviceRoleKey?.trim() || undefined;
            const databaseUrl = input.databaseUrl?.trim() || undefined;

            let connected: { ref: string; url: string };
            try {
                connected = await connectSupabaseBackend({
                    projectId: project.id,
                    supabaseUrl: input.supabaseUrl,
                    anonKey: input.anonKey,
                    serviceRoleKey,
                    databaseUrl,
                });
            } catch (error) {
                const rawMessage =
                    error instanceof Error
                        ? error.message
                        : "Failed to connect Supabase project.";
                throw new TRPCError({
                    code: "BAD_REQUEST",
                    message: redactSecretTokens(rawMessage, [
                        input.anonKey,
                        serviceRoleKey ?? "",
                        databaseUrl ?? "",
                    ]),
                });
            }

            const staleKeys: string[] = [];
            const switchedSource =
                project.backendMode !== "SUPABASE" ||
                project.managedDbRef !== connected.ref;
            if (!databaseUrl && switchedSource) {
                staleKeys.push("DATABASE_URL");
            }
            if (!serviceRoleKey && switchedSource) {
                staleKeys.push("SUPABASE_SERVICE_ROLE_KEY");
            }
            if (staleKeys.length > 0) {
                await deleteProjectSecrets(project.id, staleKeys);
            }

            const nextAuthEnabled = input.enableAuth ?? project.authEnabled;
            if (nextAuthEnabled) {
                await ensureAuthSecret(project.id);
            }

            const updated = await prisma.project.update({
                where: { id: project.id },
                data: {
                    backendMode: "SUPABASE",
                    managedDbRef: connected.ref,
                    authEnabled: nextAuthEnabled,
                },
            });

            return getBackendStatusPayload(updated);
        }),

    setAuthEnabled: protectedProcedure
        .input(
            z.object({
                projectId: z.string().min(1, { message: "Project ID is required" }),
                enabled: z.boolean(),
            }),
        )
        .mutation(async ({ input, ctx }) => {
            const { project } = await requireProjectAccess(
                input.projectId,
                ctx.auth.userId,
                "OWNER",
            );

            if (input.enabled) {
                if (project.backendMode !== "SUPABASE" && !isEnvEncryptionConfigured()) {
                    throw new TRPCError({
                        code: "PRECONDITION_FAILED",
                        message:
                            "NOVA_ENV_ENCRYPTION_KEY is required on the server to generate AUTH_SECRET.",
                    });
                }
                if (isEnvEncryptionConfigured()) {
                    await ensureAuthSecret(project.id);
                }
            }

            const updated = await prisma.project.update({
                where: { id: project.id },
                data: { authEnabled: input.enabled },
                select: { authEnabled: true },
            });

            return { authEnabled: updated.authEnabled };
        }),

    disconnect: protectedProcedure
        .input(
            z.object({
                projectId: z.string().min(1, { message: "Project ID is required" }),
                deleteNeonProject: z.boolean().optional(),
            }),
        )
        .mutation(async ({ input, ctx }) => {
            const { project } = await requireProjectAccess(
                input.projectId,
                ctx.auth.userId,
                "OWNER",
            );

            if (
                project.backendMode === "NEON_POSTGRES" &&
                project.managedDbRef &&
                input.deleteNeonProject
            ) {
                await deleteNeonDatabase(project.managedDbRef);
            }

            await deleteProjectSecrets(project.id, [...MANAGED_BACKEND_SECRET_KEYS]);

            const updated = await prisma.project.update({
                where: { id: project.id },
                data: {
                    backendMode: "SQLITE",
                    managedDbRef: null,
                },
            });

            if (updated.authEnabled && isEnvEncryptionConfigured()) {
                await ensureAuthSecret(project.id);
            }

            return getBackendStatusPayload(updated);
        }),
});
