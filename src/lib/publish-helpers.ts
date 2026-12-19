import { isEnvFilePath } from "@/lib/env-filter";
import { getNovaRustBridge } from "@/lib/rust-core/bridge";

export const GITHUB_REPO_NAME_REGEX = /^[a-zA-Z0-9._-]+$/;
export const GITHUB_REPO_FULL_NAME_REGEX = /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/;
export const VERCEL_PROJECT_NAME_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,98}[a-z0-9])?$/;
export const CUSTOM_DOMAIN_REGEX =
    /^(?=.{4,253}$)(?!.*\.(?:local|localhost|internal|arpa)$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9](?:[a-z0-9-]{0,57}[a-z0-9])?)$/;

export const MAX_PULLED_FILE_BYTES = 500_000;
export const MAX_PULLED_FILES = 200;

const IGNORED_PULL_DIRS = new Set([
    ".git",
    "node_modules",
    ".next",
    "dist",
    ".turbo",
]);

const BINARY_EXTENSIONS = new Set([
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".webp",
    ".ico",
    ".pdf",
    ".zip",
    ".woff",
    ".woff2",
    ".ttf",
    ".otf",
    ".mp4",
    ".mp3",
    ".db",
    ".sqlite",
    ".sqlite3",
    ".exe",
    ".dmg",
    ".wasm",
]);

/**
 * Scrubs explicit secret strings and common GitHub / Bearer token patterns from error messages.
 */
export function redactSecretTokens(message: string, secrets: string[] = []): string {
    const rust = getNovaRustBridge();
    if (rust) return rust.redactSecretTokens(message, secrets);
    let out = message;
    const uniqueSecrets = [
        ...new Set(secrets.map((s) => s.trim()).filter((s) => s.length > 0)),
    ].sort((a, b) => b.length - a.length);

    for (const secret of uniqueSecrets) {
        out = out.replaceAll(secret, "[redacted]");
    }

    out = out
        .replace(/github_pat_[A-Za-z0-9_]+/g, "[redacted]")
        .replace(/gh[pousr]_[A-Za-z0-9_]+/g, "[redacted]")
        .replace(/Bearer\s+\S+/gi, "[redacted]");

    return out;
}

/**
 * Validates and normalizes a repository file path for pulling from GitHub.
 * Returns null when the path is unsafe, an `.env*` file, inside an ignored directory, or binary.
 */
export function normalizeAllowedPullPath(rawPath: string): string | null {
    const rust = getNovaRustBridge();
    if (rust) return rust.normalizeAllowedPullPath(rawPath);
    const normalized = rawPath.trim().replace(/^\/+/, "");
    if (!normalized || normalized.includes("\u0000") || normalized.includes("\\")) {
        return null;
    }

    const segments = normalized.split("/");
    if (
        segments.some(
            (seg) =>
                seg === "" ||
                seg === "." ||
                seg === ".." ||
                seg === "__proto__" ||
                IGNORED_PULL_DIRS.has(seg),
        )
    ) {
        return null;
    }

    if (isEnvFilePath(normalized)) {
        return null;
    }

    const fileName = segments[segments.length - 1] ?? "";
    const dotIndex = fileName.lastIndexOf(".");
    if (dotIndex > 0) {
        const ext = fileName.slice(dotIndex).toLowerCase();
        if (BINARY_EXTENSIONS.has(ext)) {
            return null;
        }
    }

    return normalized;
}

/**
 * Sanitizes files pulled from a remote GitHub repository:
 * normalizes leading slashes, blocks path traversal and `.env*` files,
 * ignores build/dependency folders and binary extensions, skips null-byte or
 * oversized (>500 KB) files, and caps total files at 200.
 */
export function sanitizePulledFiles(
    entries: Array<{ path: string; content: string }>,
): { files: Record<string, string>; skipped: number } {
    const rust = getNovaRustBridge();
    if (rust) return rust.sanitizePulledFiles(entries);
    const files: Record<string, string> = {};
    let fileCount = 0;
    let skipped = 0;

    for (const entry of entries) {
        if (!entry || typeof entry.path !== "string" || typeof entry.content !== "string") {
            skipped++;
            continue;
        }

        const normalized = normalizeAllowedPullPath(entry.path);
        if (!normalized) {
            skipped++;
            continue;
        }

        if (entry.content.includes("\u0000")) {
            skipped++;
            continue;
        }

        if (Buffer.byteLength(entry.content, "utf8") > MAX_PULLED_FILE_BYTES) {
            skipped++;
            continue;
        }

        const alreadyPresent = Object.hasOwn(files, normalized);
        if (!alreadyPresent && fileCount >= MAX_PULLED_FILES) {
            skipped++;
            continue;
        }

        files[normalized] = entry.content;
        if (!alreadyPresent) {
            fileCount++;
        }
    }

    return { files, skipped };
}
