import "server-only";
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { encryptSecret, isEnvEncryptionConfigured } from "@/lib/env-crypto";
import { redactSecretTokens } from "@/lib/publish-helpers";
import { validatePostgresUrl, validateSupabaseUrl } from "@/lib/backend-blueprints";

export const MANAGED_BACKEND_SECRET_KEYS = [
    "DATABASE_URL",
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
] as const;

interface NeonCreateProjectResponse {
    project?: {
        id?: string;
    };
    connection_uris?: Array<{
        connection_uri?: string;
        connection_parameters?: {
            host?: string;
        };
    }>;
    message?: string;
    error?: string;
}

function sanitizeBackendErrorMessage(
    raw: string,
    secrets: Array<string | undefined | null> = [],
): string {
    const cleanSecrets = secrets.filter((s): s is string => Boolean(s && s.trim()));
    return redactSecretTokens(raw, cleanSecrets).replace(
        /postgres(?:ql)?:\/\/[^\s"'<>]+/gi,
        "[redacted]",
    );
}

/**
 * Returns true when `NEON_API_KEY` is configured on the server for 1-click Neon Postgres provisioning.
 */
export function isNeonProvisioningConfigured(): boolean {
    return Boolean(process.env.NEON_API_KEY?.trim());
}

/**
 * Encrypts a secret value with `NOVA_ENV_ENCRYPTION_KEY` and upserts it into `ProjectEnvVar`.
 */
export async function upsertProjectSecret(
    projectId: string,
    key: string,
    value: string,
): Promise<void> {
    if (!isEnvEncryptionConfigured()) {
        throw new Error(
            "NOVA_ENV_ENCRYPTION_KEY is not configured on the server. Set a 32-byte base64 key to encrypt backend credentials.",
        );
    }

    const encryptedValue = encryptSecret(value);
    await prisma.projectEnvVar.upsert({
        where: {
            projectId_key: {
                projectId,
                key,
            },
        },
        create: {
            projectId,
            key,
            value: encryptedValue,
        },
        update: {
            value: encryptedValue,
        },
    });
}

/**
 * Deletes the specified secret keys from `ProjectEnvVar` for a project.
 */
export async function deleteProjectSecrets(
    projectId: string,
    keys: string[],
): Promise<void> {
    if (keys.length === 0) return;
    await prisma.projectEnvVar.deleteMany({
        where: {
            projectId,
            key: { in: keys },
        },
    });
}

/**
 * Ensures `AUTH_SECRET` exists in encrypted `ProjectEnvVar` for the given project,
 * generating a 256-bit random hex secret if missing.
 */
export async function ensureAuthSecret(projectId: string): Promise<void> {
    const existing = await prisma.projectEnvVar.findUnique({
        where: {
            projectId_key: {
                projectId,
                key: "AUTH_SECRET",
            },
        },
        select: { id: true },
    });

    if (existing) {
        return;
    }

    const secret = randomBytes(32).toString("hex");
    try {
        await upsertProjectSecret(projectId, "AUTH_SECRET", secret);
    } catch (error) {
        const raw = error instanceof Error ? error.message : "Could not save AUTH_SECRET.";
        throw new Error(sanitizeBackendErrorMessage(raw, [secret]));
    }
}

async function parseNeonError(res: Response, apiKey: string): Promise<string> {
    try {
        const text = await res.text();
        if (text) {
            try {
                const parsed = JSON.parse(text) as { message?: string; error?: string };
                const detail = parsed.message || parsed.error;
                if (detail) {
                    return sanitizeBackendErrorMessage(
                        `Neon API error (HTTP ${res.status}): ${detail}`,
                        [apiKey],
                    );
                }
            } catch {
                return sanitizeBackendErrorMessage(
                    `Neon API error (HTTP ${res.status}): ${text.slice(0, 200)}`,
                    [apiKey],
                );
            }
        }
    } catch {
        // Ignore body read error.
    }
    return `Neon API error (HTTP ${res.status}).`;
}

/**
 * Provisions a dedicated Neon PostgreSQL project via the Neon v2 API and stores its
 * connection string encrypted as `DATABASE_URL` in `ProjectEnvVar`.
 * Never returns the raw connection URI.
 */
export async function provisionNeonDatabase(
    projectId: string,
    projectName: string,
): Promise<{ providerRef: string; host: string }> {
    const apiKey = process.env.NEON_API_KEY?.trim();
    if (!apiKey) {
        throw new Error(
            "NEON_API_KEY is not configured. Add NEON_API_KEY in your Vercel environment variables to enable 1-click Neon Postgres provisioning.",
        );
    }
    if (!isEnvEncryptionConfigured()) {
        throw new Error(
            "NOVA_ENV_ENCRYPTION_KEY is not configured on the server. Set a 32-byte base64 key to encrypt project database credentials.",
        );
    }

    const slug =
        projectName
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "")
            .slice(0, 24)
            .replace(/-+$/g, "") || "app";
    const shortId =
        projectId
            .replace(/[^a-z0-9]/gi, "")
            .toLowerCase()
            .slice(0, 8) || randomBytes(4).toString("hex");
    const neonProjectName = `nova-${slug}-${shortId}`;

    let providerRef = "";
    let connectionUri = "";

    try {
        const res = await fetch("https://console.neon.tech/api/v2/projects", {
            method: "POST",
            headers: {
                Authorization: `Bearer ${apiKey}`,
                "Content-Type": "application/json",
                Accept: "application/json",
            },
            body: JSON.stringify({
                project: {
                    name: neonProjectName,
                },
            }),
            signal: AbortSignal.timeout(20_000),
        });

        if (!res.ok) {
            throw new Error(await parseNeonError(res, apiKey));
        }

        const data = (await res.json()) as NeonCreateProjectResponse;
        providerRef = data.project?.id?.trim() ?? "";
        connectionUri = data.connection_uris?.[0]?.connection_uri?.trim() ?? "";

        if (!providerRef || !connectionUri) {
            throw new Error("Neon API did not return a project ID and connection URI.");
        }

        let host = "";
        try {
            host = new URL(connectionUri).hostname;
        } catch {
            host = data.connection_uris?.[0]?.connection_parameters?.host?.trim() ?? "";
        }

        await upsertProjectSecret(projectId, "DATABASE_URL", connectionUri);

        return { providerRef, host };
    } catch (error) {
        if (providerRef) {
            await deleteNeonDatabase(providerRef).catch(() => {});
        }
        const raw =
            error instanceof Error
                ? error.message
                : "Failed to provision Neon Postgres database.";
        throw new Error(sanitizeBackendErrorMessage(raw, [apiKey, connectionUri]));
    }
}

/**
 * Best-effort deletion of a provisioned Neon project. Swallows errors so project
 * deletion and disconnection never fail if Neon already removed the project.
 */
export async function deleteNeonDatabase(providerRef: string): Promise<void> {
    const apiKey = process.env.NEON_API_KEY?.trim();
    const cleanRef = providerRef.trim();
    if (!apiKey || !cleanRef) return;

    try {
        const res = await fetch(
            `https://console.neon.tech/api/v2/projects/${encodeURIComponent(cleanRef)}`,
            {
                method: "DELETE",
                headers: {
                    Authorization: `Bearer ${apiKey}`,
                    Accept: "application/json",
                },
                signal: AbortSignal.timeout(15_000),
            },
        );
        if (!res.ok && res.status !== 404) {
            const msg = await parseNeonError(res, apiKey);
            console.warn(`[managed-backend] Could not delete Neon project ${cleanRef}: ${msg}`);
        }
    } catch (error) {
        const raw = error instanceof Error ? error.message : String(error);
        console.warn(
            `[managed-backend] Could not delete Neon project ${cleanRef}: ${sanitizeBackendErrorMessage(raw, [apiKey])}`,
        );
    }
}

/**
 * Validates and verifies a live Supabase project connection, then stores its
 * credentials encrypted in `ProjectEnvVar`.
 */
export async function connectSupabaseBackend(input: {
    projectId: string;
    supabaseUrl: string;
    anonKey: string;
    serviceRoleKey?: string;
    databaseUrl?: string;
}): Promise<{ ref: string; url: string }> {
    const urlCheck = validateSupabaseUrl(input.supabaseUrl);
    if (!urlCheck.ok) {
        throw new Error(urlCheck.error);
    }

    const anonKey = input.anonKey.trim();
    if (!anonKey) {
        throw new Error("Supabase Anon Key is required.");
    }

    const serviceRoleKey = input.serviceRoleKey?.trim() || undefined;
    const databaseUrl = input.databaseUrl?.trim() || undefined;

    if (databaseUrl) {
        const pgCheck = validatePostgresUrl(databaseUrl);
        if (!pgCheck.ok) {
            throw new Error(pgCheck.error);
        }
    }

    if (!isEnvEncryptionConfigured()) {
        throw new Error(
            "NOVA_ENV_ENCRYPTION_KEY is not configured on the server. Set a 32-byte base64 key to encrypt Supabase credentials.",
        );
    }

    const secrets = [anonKey, serviceRoleKey, databaseUrl];

    try {
        const res = await fetch(`${urlCheck.url}/rest/v1/`, {
            method: "GET",
            headers: {
                apikey: anonKey,
            },
            redirect: "manual",
            signal: AbortSignal.timeout(8_000),
        });

        if (res.status >= 500) {
            throw new Error(
                `Supabase returned a server error (HTTP ${res.status}). Check your project status and try again.`,
            );
        }
        if (res.status === 401 || res.status === 403) {
            throw new Error(
                `Supabase rejected the provided API key (HTTP ${res.status}). Verify your Project URL and Anon Key.`,
            );
        }
        if (res.status === 404) {
            throw new Error(
                "Supabase project could not be found (HTTP 404). Verify your Project URL.",
            );
        }

        await upsertProjectSecret(input.projectId, "NEXT_PUBLIC_SUPABASE_URL", urlCheck.url);
        await upsertProjectSecret(input.projectId, "NEXT_PUBLIC_SUPABASE_ANON_KEY", anonKey);

        if (serviceRoleKey) {
            await upsertProjectSecret(
                input.projectId,
                "SUPABASE_SERVICE_ROLE_KEY",
                serviceRoleKey,
            );
        }
        if (databaseUrl) {
            await upsertProjectSecret(input.projectId, "DATABASE_URL", databaseUrl);
        }

        return {
            ref: urlCheck.ref,
            url: urlCheck.url,
        };
    } catch (error) {
        const raw =
            error instanceof Error
                ? error.message
                : "Could not verify Supabase connection.";
        throw new Error(sanitizeBackendErrorMessage(raw, secrets));
    }
}
