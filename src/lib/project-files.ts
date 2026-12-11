import type { Sandbox } from "@e2b/code-interpreter";
import { del, get, list } from "@vercel/blob";
import { prisma } from "@/lib/db";
import { Prisma } from "@/generated/prisma";
import { attachmentsSchema, uploadPrefix, type Attachment, type FileAttachment } from "@/lib/attachments";

/* What a sandbox needs besides the saved source files: the images the user
   uploaded (binary, so kept in Blob, not in the saved files) and the
   dependencies a full-stack app added to package.json. Used when a build
   starts and when a stopped preview is started again. */

export async function readBlob(pathname: string): Promise<Buffer | null> {
    const file = await get(pathname, { access: "private" });
    if (!file || file.statusCode !== 200 || !file.stream) return null;
    return Buffer.from(await new Response(file.stream).arrayBuffer());
}

/** Where an uploaded image is copied in the generated app (served as /uploads/...). */
export function assetPath(file: FileAttachment): string {
    const base = file.pathname.split("/").pop() ?? file.name;
    return `public/uploads/${base.replace(/[^\w.-]+/g, "-").toLowerCase()}`;
}

export type AppAsset = { pathname: string; path: string };

/** Uploaded images the generated app can use; recording frames and PDFs are references only. */
export function appAssets(attachments: Attachment[]): AppAsset[] {
    return attachments
        .filter((a): a is FileAttachment => a.kind === "file" && !a.from && a.contentType.startsWith("image/"))
        .map((f) => ({ pathname: f.pathname, path: assetPath(f) }));
}

/** Copies every image the user uploaded in this project into the sandbox. */
export async function writeProjectAssets(sandbox: Sandbox, projectId: string): Promise<number> {
    const messages = await prisma.message.findMany({
        where: { projectId, role: "USER", attachments: { not: Prisma.DbNull } },
        select: { attachments: true },
    });
    const assets = messages.flatMap((m) => {
        const parsed = attachmentsSchema.safeParse(m.attachments);
        return parsed.success ? appAssets(parsed.data) : [];
    });
    let written = 0;
    for (const asset of assets) {
        const data = await readBlob(asset.pathname).catch(() => null);
        if (!data) continue;
        await sandbox.files.write(asset.path, new Blob([new Uint8Array(data)]));
        written++;
    }
    return written;
}

/** Uploaded files and SQLite snapshots referenced by a project, for deleting them with the project. */
export async function projectUploadPathnames(projectId: string): Promise<string[]> {
    const [messages, snapshots] = await Promise.all([
        prisma.message.findMany({
            where: { projectId, attachments: { not: Prisma.DbNull } },
            select: { attachments: true },
        }),
        prisma.fragment.findMany({
            where: { message: { projectId }, dbSnapshotPath: { not: null } },
            select: { dbSnapshotPath: true },
        }),
    ]);
    const uploads = messages.flatMap((m) => {
        const parsed = attachmentsSchema.safeParse(m.attachments);
        return parsed.success ? parsed.data.flatMap((a) => (a.kind === "file" ? [a.pathname] : [])) : [];
    });
    const dbs = snapshots.map((s) => s.dbSnapshotPath).filter((p): p is string => !!p);
    return [...new Set([...uploads, ...dbs])];
}

export async function deleteUploads(pathnames: string[]) {
    for (let i = 0; i < pathnames.length; i += 100) await del(pathnames.slice(i, i + 100));
}

/** Every file a user ever uploaded, including ones never sent; for account deletion. */
export async function deleteUserUploads(userId: string) {
    let cursor: string | undefined;
    do {
        const page = await list({ prefix: uploadPrefix(userId), cursor, limit: 1000 });
        await deleteUploads(page.blobs.map((b) => b.pathname));
        cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
}

/** Installs the project's dependencies when it saved its own package.json. */
export async function installDependencies(sandbox: Sandbox, files: Record<string, string>) {
    if (!files["package.json"]) return;
    await sandbox.commands.run("npm install --no-audit --no-fund --loglevel=error", { timeoutMs: 240_000 });
}

export const DEV_SERVER_LOG = "/tmp/next-dev.log";

/**
 * Makes sure the app's dev server answers on port 3000, starting it again if
 * it has died. The template starts `next dev` once, as the sandbox's start
 * command, and nothing restarted it: when it crashed (seen after installing
 * packages), every later check got no answer, repairs could not help, and the
 * preview showed "port is not open". A restarted server logs to DEV_SERVER_LOG.
 */
export async function ensureDevServer(
    sandbox: Sandbox,
    waitMs = 60_000,
    forceRestart = false,
): Promise<"running" | "restarted" | "down"> {
    // A check must never fail the build: any command error counts as "no answer".
    const answers = async () => {
        try {
            const r = await sandbox.commands.run("curl -s -o /dev/null -m 4 -w '%{http_code}' http://localhost:3000 || true", { timeoutMs: 10_000 });
            return r.stdout.trim() !== "000";
        } catch {
            return false;
        }
    };
    if (!forceRestart) {
        if (await answers()) return "running";
        // It may still be starting or compiling: give it a while before restarting.
        for (let i = 0; i < 3; i++) {
            await new Promise((r) => setTimeout(r, 4_000));
            if (await answers()) return "running";
        }
    }

    // A server can also hang rather than die (seen after a version's files
    // replaced the last one's under a running full-stack app): it keeps port
    // 3000, so a new one exits with EADDRINUSE. Stop any old server first.
    // -p 3000: never let the new one drift to 3001.
    // As root, like the template's start command: the first server's .next
    // files are root's, and a server started as "user" died with EACCES.
    // stdin from /dev/null: otherwise the background server keeps the command
    // open and E2B fails it with deadline_exceeded.
    try {
        // Its own command, with bracketed patterns: pkill -f matches whole
        // command lines, and one that also started the server, or spelled
        // the pattern plainly, would kill the shell running it.
        await sandbox.commands.run("pkill -KILL -f '[n]ext dev|[n]ext-server|[.]next/transform' ; sleep 1; true", { timeoutMs: 10_000, user: "root" });
        // background: return at once. Waiting on it hit E2B's deadline every
        // time (15 seconds lost per restart); setsid keeps the server alive
        // when E2B later ends the wrapper command.
        await sandbox.commands.run(
            `cd /home/user && setsid nohup npx next dev --turbopack -p 3000 > ${DEV_SERVER_LOG} 2>&1 < /dev/null &`,
            { background: true, timeoutMs: 15_000, user: "root" },
        );
    } catch (error) {
        console.error("Could not start the dev server:", error);
    }
    const deadline = Date.now() + waitMs;
    while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 2_000));
        if (await answers()) return "restarted";
    }
    return "down";
}
