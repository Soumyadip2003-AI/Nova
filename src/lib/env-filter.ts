/**
 * Matches `.env` or `.env.*` file paths at the root or inside any subdirectory.
 * Safe for both server and client modules.
 */
export const ENV_FILE_PATH_RE = /(^|\/)\.env(\.|$)/;

/** Returns true if a file path points to a `.env` or `.env.*` file. */
export function isEnvFilePath(filePath: string): boolean {
    return ENV_FILE_PATH_RE.test(filePath.trim());
}

/** Returns a shallow copy of `files` with all `.env` / `.env.*` paths removed. */
export function stripEnvFiles(files: Record<string, string>): Record<string, string> {
    const filtered: Record<string, string> = {};
    for (const [filePath, content] of Object.entries(files)) {
        if (isEnvFilePath(filePath)) continue;
        filtered[filePath] = content;
    }
    return filtered;
}
