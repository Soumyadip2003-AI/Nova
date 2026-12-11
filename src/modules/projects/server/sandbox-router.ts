import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { prisma } from "@/lib/db";
import { requireFragmentAccess } from "@/lib/project-access";
import { createTRPCRouter, protectedProcedure } from "@/trpc/init";
import { isEnvFilePath } from "@/lib/env-filter";
import { readSandboxLogs, writeSandboxFile } from "@/lib/sandbox-sync";

const relativeFilePathSchema = z
    .string()
    .min(1, { message: "File path is required" })
    .max(200, { message: "File path is too long" })
    .refine((value) => !value.startsWith("/") && !value.startsWith("\\"), {
        message: "File path must be relative",
    })
    .refine((value) => !value.includes("..") && !value.includes("\\") && !value.includes("\0"), {
        message: "Invalid file path",
    });

export const sandboxRouter = createTRPCRouter({
    updateFile: protectedProcedure
        .input(
            z.object({
                fragmentId: z.string().min(1, { message: "Fragment ID is required" }),
                path: relativeFilePathSchema,
                content: z.string().max(500_000, { message: "File content is too large" }),
            }),
        )
        .mutation(async ({ input, ctx }) => {
            if (isEnvFilePath(input.path)) {
                throw new TRPCError({
                    code: "BAD_REQUEST",
                    message: "Environment files (.env*) cannot be edited directly. Manage secrets in Project Secrets.",
                });
            }

            const { fragment } = await requireFragmentAccess(
                input.fragmentId,
                ctx.auth.userId,
                "EDITOR",
            );

            const existingFiles: Record<string, string> =
                fragment.files &&
                typeof fragment.files === "object" &&
                !Array.isArray(fragment.files)
                    ? { ...(fragment.files as Record<string, string>) }
                    : {};

            const updatedFiles: Record<string, string> = {
                ...existingFiles,
                [input.path]: input.content,
            };

            await prisma.fragment.update({
                where: { id: fragment.id },
                data: { files: updatedFiles },
            });

            const { synced } = await writeSandboxFile(
                fragment.sandboxUrl,
                input.path,
                input.content,
            );

            return {
                synced,
                files: updatedFiles,
            };
        }),

    getLogs: protectedProcedure
        .input(
            z.object({
                fragmentId: z.string().min(1, { message: "Fragment ID is required" }),
            }),
        )
        .query(async ({ input, ctx }) => {
            const { fragment } = await requireFragmentAccess(
                input.fragmentId,
                ctx.auth.userId,
                "EDITOR",
            );

            return readSandboxLogs(fragment.sandboxUrl);
        }),
});
