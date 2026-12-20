import { Sandbox } from "@e2b/code-interpreter";
import {
    ensureDevServer,
    installDependencies,
    writeProjectAssets,
    writeSandboxFiles,
} from "@/lib/project-files";
import { restoreSqliteSnapshot } from "@/lib/db-snapshot";
import { envFileContent, getProjectEnv } from "@/lib/project-env";
import { isEnvFilePath } from "@/lib/env-filter";

const TEMPLATE_ID = () => process.env.E2B_TEMPLATE_ID || "c7kxk6kebmrc9xzxb09f";

/**
 * Start a fresh sandbox running the given files and return its preview URL.
 * The template starts the Next.js dev server on port 3000 by itself. The
 * user's uploaded images, a full-stack app's packages, and any saved SQLite
 * database snapshot are restored concurrently.
 */
export async function startPreview(
    files: Record<string, string>,
    isPro: boolean,
    projectId: string,
    dbSnapshotPath?: string | null,
): Promise<string> {
    const sandbox = isPro
        ? await Sandbox.create(TEMPLATE_ID(), { timeoutMs: 1_200_000 })
        : await Sandbox.create(TEMPLATE_ID(), { timeoutMs: 15 * 60 * 1000 });

    const safeEntries = Object.entries(files).filter(([path]) => !isEnvFilePath(path));
    await writeSandboxFiles(sandbox, safeEntries);

    let injectedEnv = false;
    await Promise.all([
        installDependencies(sandbox, files),
        writeProjectAssets(sandbox, projectId),
        dbSnapshotPath ? restoreSqliteSnapshot(sandbox, dbSnapshotPath) : Promise.resolve(),
        (async () => {
            try {
                const projectEnv = await getProjectEnv(projectId);
                if (Object.keys(projectEnv).length > 0) {
                    await sandbox.files.write(".env.local", envFileContent(projectEnv));
                    injectedEnv = true;
                }
            } catch (error) {
                console.error("Failed to inject project environment variables into preview sandbox:", error);
            }
        })(),
    ]);

    // Restart dev server when .env.local was injected (so process.env loads it) or if packages changed.
    if (injectedEnv) await ensureDevServer(sandbox, 30_000, true);
    else if (files["package.json"]) await ensureDevServer(sandbox, 30_000);
    return `https://${sandbox.getHost(3000)}`;
}

/** True when the preview still answers; E2B returns 502 once a sandbox has stopped. */
export async function isPreviewAlive(url: string): Promise<boolean> {
    try {
        const res = await fetch(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(8000) });
        return res.status !== 502 && res.status !== 404;
    } catch {
        return false;
    }
}
