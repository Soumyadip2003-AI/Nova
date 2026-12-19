import { getNovaRustBridge } from "@/lib/rust-core/bridge";

/**
 * Matches `.env` or `.env.*` file paths at the root or inside any subdirectory.
 * Safe for both server and client modules.
 */
export const ENV_FILE_PATH_RE = /(^|\/)\.env(\.|$)/;

/** Returns true if a file path points to a `.env` or `.env.*` file. */
export function isEnvFilePath(filePath: string): boolean {
    const rust = getNovaRustBridge();
    if (rust) return rust.isEnvFilePath(filePath);
    return ENV_FILE_PATH_RE.test(filePath.trim());
}

/** Returns a shallow copy of `files` with all `.env` / `.env.*` paths removed. */
export function stripEnvFiles(files: Record<string, string>): Record<string, string> {
    const rust = getNovaRustBridge();
    if (rust) return rust.stripEnvFiles(files);
    const filtered: Record<string, string> = {};
    for (const [filePath, content] of Object.entries(files)) {
        if (isEnvFilePath(filePath)) continue;
        filtered[filePath] = content;
    }
    return filtered;
}
