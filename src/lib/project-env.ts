import { prisma } from "@/lib/db";
import { decryptSecret } from "@/lib/env-crypto";

function escapeEnvValue(value: string): string {
    return value
        .replace(/\\/g, "\\\\")
        .replace(/"/g, '\\"')
        .replace(/\r/g, "\\r")
        .replace(/\n/g, "\\n");
}

/**
 * Loads and decrypts all environment variables for a project.
 * Undecryptable entries are skipped with a warning logging only the key name.
 */
export async function getProjectEnv(projectId: string): Promise<Record<string, string>> {
    const rows = await prisma.projectEnvVar.findMany({
        where: { projectId },
        orderBy: { key: "asc" },
        select: { key: true, value: true },
    });

    const result: Record<string, string> = {};
    for (const row of rows) {
        try {
            result[row.key] = decryptSecret(row.value);
        } catch {
            // Never log encrypted or decrypted values — only the key name.
            console.warn(`[project-env] Skipping undecryptable env var: ${row.key}`);
        }
    }
    return result;
}

/**
 * Returns the sorted list of environment variable key names configured for a project.
 */
export async function projectEnvKeys(projectId: string): Promise<string[]> {
    const rows = await prisma.projectEnvVar.findMany({
        where: { projectId },
        orderBy: { key: "asc" },
        select: { key: true },
    });
    return rows.map((row) => row.key);
}

/**
 * Formats an env record as `.env.local` content (`KEY="..."`), escaping
 * backslashes, double quotes, `\r`, and `\n`.
 */
export function envFileContent(record: Record<string, string>): string {
    const entries = Object.entries(record);
    if (entries.length === 0) return "";
    return entries.map(([key, value]) => `${key}="${escapeEnvValue(value)}"`).join("\n") + "\n";
}
