import { Sandbox } from "@e2b/code-interpreter";
import { DEV_SERVER_LOG } from "@/lib/project-files";

const E2B_HOST_RE = /^\d+-([a-z0-9_-]+)\.e2b\.(?:app|dev)$/i;
const MAX_LOG_BYTES = 8000;

/**
 * Extracts the E2B sandbox ID from a preview URL such as
 * `https://3000-<sandboxId>.e2b.app` or `https://3000-<sandboxId>.e2b.dev`.
 */
export function extractSandboxId(sandboxUrl: string): string | null {
    if (!sandboxUrl) return null;
    try {
        const { hostname } = new URL(sandboxUrl);
        const match = E2B_HOST_RE.exec(hostname);
        return match ? match[1] : null;
    } catch {
        return null;
    }
}

/**
 * Best-effort write of a single file into a running E2B sandbox.
 * Never throws if the sandbox has already stopped or cannot be reached.
 */
export async function writeSandboxFile(
    sandboxUrl: string,
    filePath: string,
    content: string,
): Promise<{ synced: boolean }> {
    const sandboxId = extractSandboxId(sandboxUrl);
    if (!sandboxId) return { synced: false };

    try {
        const sandbox = await Sandbox.connect(sandboxId);
        await sandbox.files.write(filePath, content);
        return { synced: true };
    } catch {
        return { synced: false };
    }
}

/**
 * Connects to a running E2B sandbox and tails the last 8000 bytes of the
 * Next.js dev server log. Returns `{ alive: false, logs: "" }` if the
 * sandbox is stopped or unreachable.
 */
export async function readSandboxLogs(
    sandboxUrl: string,
): Promise<{ alive: boolean; logs: string }> {
    const sandboxId = extractSandboxId(sandboxUrl);
    if (!sandboxId) return { alive: false, logs: "" };

    try {
        const sandbox = await Sandbox.connect(sandboxId);
        const result = await sandbox.commands.run(
            `tail -c ${MAX_LOG_BYTES} ${DEV_SERVER_LOG} 2>/dev/null || true`,
            { timeoutMs: 8_000 },
        );
        return {
            alive: true,
            logs: (result.stdout ?? "").slice(-MAX_LOG_BYTES),
        };
    } catch {
        return { alive: false, logs: "" };
    }
}
