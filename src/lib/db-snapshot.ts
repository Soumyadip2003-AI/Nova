import type { Sandbox } from "@e2b/code-interpreter";
import { get, put } from "@vercel/blob";

const SQLITE_DB_PATH = "data/app.db";
const MAX_SNAPSHOT_BYTES = 10 * 1024 * 1024; // 10 MB

/**
 * Saves the generated app's SQLite database (`data/app.db`) to private Vercel Blob
 * storage so user data survives sandbox restarts and follow-up builds.
 * Best-effort: returns `null` when skipped or on any error so builds never fail.
 */
export async function saveSqliteSnapshot(
    sandbox: Sandbox,
    projectId: string,
    fragmentId: string,
): Promise<string | null> {
    if (!process.env.BLOB_READ_WRITE_TOKEN) return null;

    try {
        const result = await sandbox.commands.run(
            `node -e 'const fs=require("fs");const p=${JSON.stringify(SQLITE_DB_PATH)};if(!fs.existsSync(p))process.exit(0);const st=fs.statSync(p);if(!st.isFile()||st.size===0||st.size>${MAX_SNAPSHOT_BYTES})process.exit(0);process.stdout.write(fs.readFileSync(p).toString("base64"));'`,
            { timeoutMs: 30_000 },
        );

        const encoded = result.stdout.trim();
        if (!encoded) return null;

        const buffer = Buffer.from(encoded, "base64");
        if (buffer.length === 0 || buffer.length > MAX_SNAPSHOT_BYTES) return null;

        const blob = await put(`db-snapshots/${projectId}/${fragmentId}.db`, buffer, {
            access: "private",
            allowOverwrite: true,
            contentType: "application/octet-stream",
        });

        return blob.pathname;
    } catch (error) {
        console.error("Failed to save SQLite snapshot:", error);
        return null;
    }
}

/**
 * Restores a previously saved SQLite snapshot from private Vercel Blob storage
 * into `data/app.db` inside the sandbox.
 * Best-effort: returns `false` on any error.
 */
export async function restoreSqliteSnapshot(
    sandbox: Sandbox,
    dbSnapshotPath: string,
): Promise<boolean> {
    if (!dbSnapshotPath || !process.env.BLOB_READ_WRITE_TOKEN) return false;

    try {
        const file = await get(dbSnapshotPath, { access: "private" });
        if (!file || file.statusCode !== 200 || !file.stream) return false;

        const buffer = Buffer.from(await new Response(file.stream).arrayBuffer());
        if (buffer.length === 0 || buffer.length > MAX_SNAPSHOT_BYTES) return false;

        await sandbox.commands.run("mkdir -p data", { timeoutMs: 10_000 });
        await sandbox.files.write(SQLITE_DB_PATH, new Blob([new Uint8Array(buffer)]));
        return true;
    } catch (error) {
        console.error("Failed to restore SQLite snapshot:", error);
        return false;
    }
}
