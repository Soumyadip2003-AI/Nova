import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { prisma } from "@/lib/db";
import { requireProjectAccess } from "@/lib/project-access";
import { encryptSecret, isEnvEncryptionConfigured } from "@/lib/env-crypto";
import { createTRPCRouter, protectedProcedure } from "@/trpc/init";

const ENV_KEY_REGEX = /^[A-Z][A-Z0-9_]{0,63}$/;
const MAX_VALUE_LENGTH = 4096;
const MAX_VARS_PER_PROJECT = 50;
const RESERVED_ENV_NAMES = new Set([
    "PATH",
    "NODE_ENV",
    "NODE_OPTIONS",
    "PORT",
    "HOSTNAME",
]);

function isReservedEnvKey(key: string): boolean {
    return RESERVED_ENV_NAMES.has(key) || key.startsWith("NEXT_RUNTIME");
}

export const envRouter = createTRPCRouter({
    list: protectedProcedure
        .input(
            z.object({
                projectId: z.string().min(1, { message: "Project ID is required" }),
            }),
        )
        .query(async ({ input, ctx }) => {
            await requireProjectAccess(input.projectId, ctx.auth.userId, "OWNER");

            const vars = await prisma.projectEnvVar.findMany({
                where: { projectId: input.projectId },
                orderBy: { key: "asc" },
                select: {
                    key: true,
                    updatedAt: true,
                },
            });

            return {
                configured: isEnvEncryptionConfigured(),
                vars,
            };
        }),

    upsert: protectedProcedure
        .input(
            z.object({
                projectId: z.string().min(1, { message: "Project ID is required" }),
                key: z
                    .string()
                    .regex(ENV_KEY_REGEX, {
                        message:
                            "Key must start with an uppercase letter and contain only A-Z, 0-9, and _ (max 64 chars)",
                    }),
                value: z
                    .string()
                    .max(MAX_VALUE_LENGTH, {
                        message: `Value must be at most ${MAX_VALUE_LENGTH} characters`,
                    }),
            }),
        )
        .mutation(async ({ input, ctx }) => {
            await requireProjectAccess(input.projectId, ctx.auth.userId, "OWNER");

            if (isReservedEnvKey(input.key)) {
                throw new TRPCError({
                    code: "BAD_REQUEST",
                    message: `Environment variable name "${input.key}" is reserved`,
                });
            }

            if (!isEnvEncryptionConfigured()) {
                throw new TRPCError({
                    code: "PRECONDITION_FAILED",
                    message: "Secrets need NOVA_ENV_ENCRYPTION_KEY on the server",
                });
            }

            const existing = await prisma.projectEnvVar.findUnique({
                where: {
                    projectId_key: {
                        projectId: input.projectId,
                        key: input.key,
                    },
                },
                select: { id: true },
            });

            if (!existing) {
                const count = await prisma.projectEnvVar.count({
                    where: { projectId: input.projectId },
                });
                if (count >= MAX_VARS_PER_PROJECT) {
                    throw new TRPCError({
                        code: "BAD_REQUEST",
                        message: `A project can have at most ${MAX_VARS_PER_PROJECT} environment variables`,
                    });
                }
            }

            const encryptedValue = encryptSecret(input.value);

            return prisma.projectEnvVar.upsert({
                where: {
                    projectId_key: {
                        projectId: input.projectId,
                        key: input.key,
                    },
                },
                create: {
                    projectId: input.projectId,
                    key: input.key,
                    value: encryptedValue,
                },
                update: {
                    value: encryptedValue,
                },
                select: {
                    key: true,
                    updatedAt: true,
                },
            });
        }),

    remove: protectedProcedure
        .input(
            z.object({
                projectId: z.string().min(1, { message: "Project ID is required" }),
                key: z.string().min(1, { message: "Key is required" }),
            }),
        )
        .mutation(async ({ input, ctx }) => {
            await requireProjectAccess(input.projectId, ctx.auth.userId, "OWNER");

            await prisma.projectEnvVar.deleteMany({
                where: {
                    projectId: input.projectId,
                    key: input.key,
                },
            });

            return { deleted: true };
        }),
});
