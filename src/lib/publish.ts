import "server-only";
import { isEnvFilePath } from "@/lib/env-filter";
import {
    CUSTOM_DOMAIN_REGEX,
    GITHUB_REPO_FULL_NAME_REGEX,
    GITHUB_REPO_NAME_REGEX,
    MAX_PULLED_FILES,
    MAX_PULLED_FILE_BYTES,
    VERCEL_PROJECT_NAME_REGEX,
    normalizeAllowedPullPath,
    redactSecretTokens,
    sanitizePulledFiles,
} from "@/lib/publish-helpers";

export {
    CUSTOM_DOMAIN_REGEX,
    GITHUB_REPO_FULL_NAME_REGEX,
    GITHUB_REPO_NAME_REGEX,
    VERCEL_PROJECT_NAME_REGEX,
    redactSecretTokens,
    sanitizePulledFiles,
};

export interface PushFilesToGithubParams {
    token: string;
    repoName: string;
    isPrivate: boolean;
    files: Record<string, string>;
    description?: string;
}

export interface CommitFilesToGithubRepoParams {
    token: string;
    repoFullName: string;
    branch: string;
    files: Record<string, string>;
    message: string;
}

export interface PullFilesFromGithubRepoParams {
    token: string;
    repoFullName: string;
    branch: string;
}

export interface DeployFilesToVercelParams {
    token: string;
    projectName: string;
    files: Record<string, string>;
}

export interface SyncEnvVarsToVercelParams {
    token: string;
    projectIdOrName: string;
    envVars: Record<string, string>;
}

export interface AddCustomDomainToVercelParams {
    token: string;
    projectIdOrName: string;
    domain: string;
}

export interface DnsRecordGuidance {
    type: string;
    name: string;
    value: string;
}

interface GithubErrorPayload {
    message?: string;
    errors?: Array<{ message?: string }>;
}

interface GithubRepoResponse {
    html_url: string;
    full_name: string;
    default_branch: string;
}

interface GithubRefResponse {
    object: {
        sha: string;
    };
}

interface GithubCommitResponse {
    tree: {
        sha: string;
    };
}

interface GithubShaResponse {
    sha: string;
}

interface GithubTreeResponse {
    sha: string;
    truncated?: boolean;
    tree: Array<{
        path?: string;
        mode?: string;
        type?: string;
        sha?: string;
        size?: number;
    }>;
}

interface GithubBlobResponse {
    content?: string;
    encoding?: string;
}

interface VercelDeploymentResponse {
    id?: string;
    projectId?: string;
    name?: string;
    url?: string;
    error?: {
        message?: string;
        code?: string;
    };
}

interface VercelDomainResponse {
    name?: string;
    apexName?: string;
    verified?: boolean;
    verification?: Array<{
        type?: string;
        domain?: string;
        value?: string;
    }>;
    error?: {
        message?: string;
        code?: string;
    };
}

interface VercelErrorResponse {
    error?: {
        message?: string;
        code?: string;
    };
}

const GITHUB_BATCH_SIZE = 10;
const VERCEL_ENV_BATCH_SIZE = 5;

function normalizeFilePath(filePath: string): string {
    return filePath.replace(/^\/+/, "").trim();
}

function validateRepoName(repoName: string): string {
    const trimmed = repoName.trim();
    if (
        !trimmed ||
        trimmed.length > 100 ||
        trimmed === "." ||
        trimmed === ".." ||
        !GITHUB_REPO_NAME_REGEX.test(trimmed)
    ) {
        throw new Error(
            "Invalid repository name. Use letters, numbers, dots, underscores, or hyphens.",
        );
    }
    return trimmed;
}

function validateRepoFullName(repoFullName: string): string {
    const trimmed = repoFullName.trim();
    const parts = trimmed.split("/");
    if (
        parts.length !== 2 ||
        !GITHUB_REPO_FULL_NAME_REGEX.test(trimmed) ||
        parts.some((p) => p === "." || p === ".." || p.length === 0)
    ) {
        throw new Error("Invalid GitHub repository full name (expected owner/repo).");
    }
    return trimmed;
}

function validateBranchName(branch: string): string {
    const trimmed = branch.trim();
    if (!trimmed || trimmed.includes("..") || trimmed.startsWith("/")) {
        throw new Error("Invalid GitHub branch name.");
    }
    return trimmed;
}

function encodeGithubRefBranch(branch: string): string {
    return branch
        .split("/")
        .map((segment) => encodeURIComponent(segment))
        .join("/");
}

function validateVercelProjectName(projectName: string): string {
    const trimmed = projectName.trim();
    if (
        !trimmed ||
        trimmed.includes("---") ||
        !VERCEL_PROJECT_NAME_REGEX.test(trimmed)
    ) {
        throw new Error(
            "Invalid Vercel project name. Use lowercase letters, numbers, and hyphens.",
        );
    }
    return trimmed;
}

function validateCustomDomain(domain: string): string {
    const normalized = domain.trim().toLowerCase();
    if (!CUSTOM_DOMAIN_REGEX.test(normalized)) {
        throw new Error(
            "Invalid domain name. Enter a valid hostname such as app.example.com without protocol or path.",
        );
    }
    return normalized;
}

function sanitizeFiles(files: Record<string, string>): Array<[string, string]> {
    const entries: Array<[string, string]> = [];
    for (const [rawPath, content] of Object.entries(files)) {
        const normalized = normalizeFilePath(rawPath);
        if (!normalized || typeof content !== "string") continue;
        if (isEnvFilePath(normalized)) continue;
        entries.push([normalized, content]);
    }
    if (entries.length === 0) {
        throw new Error("No files available to publish.");
    }
    return entries;
}

async function parseGithubError(res: Response, fallback: string): Promise<string> {
    try {
        const data = (await res.json()) as GithubErrorPayload;
        const detail = data.errors?.[0]?.message;
        if (detail && data.message) return `${data.message}: ${detail}`;
        if (data.message) return data.message;
    } catch {
        // Ignore JSON parse failures and use fallback.
    }
    return `${fallback} (HTTP ${res.status})`;
}

async function githubRequest<T>(
    url: string,
    token: string,
    init: RequestInit = {},
): Promise<T> {
    let res: Response;
    try {
        res = await fetch(url, {
            ...init,
            headers: {
                Authorization: `Bearer ${token}`,
                Accept: "application/vnd.github+json",
                "X-GitHub-Api-Version": "2022-11-28",
                "Content-Type": "application/json",
                "User-Agent": "Nova-App",
                ...(init.headers ?? {}),
            },
            cache: "no-store",
        });
    } catch (error) {
        const raw = error instanceof Error ? error.message : "GitHub API request failed";
        throw new Error(redactSecretTokens(raw, [token]));
    }

    if (!res.ok) {
        const rawMessage = await parseGithubError(res, "GitHub API request failed");
        const message =
            res.status === 409 ||
            (res.status === 422 && rawMessage.toLowerCase().includes("fast forward"))
                ? `${rawMessage} — pull from GitHub first before pushing.`
                : rawMessage;
        throw new Error(redactSecretTokens(message, [token]));
    }

    return (await res.json()) as T;
}

async function getBranchRefWithRetry(
    fullName: string,
    branch: string,
    token: string,
): Promise<GithubRefResponse> {
    const url = `https://api.github.com/repos/${fullName}/git/ref/heads/${encodeGithubRefBranch(branch)}`;
    let lastError: unknown;

    for (let attempt = 0; attempt < 4; attempt++) {
        try {
            return await githubRequest<GithubRefResponse>(url, token, {
                method: "GET",
            });
        } catch (error) {
            lastError = error;
            if (attempt < 3) {
                await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
            }
        }
    }

    if (lastError instanceof Error) {
        throw new Error(redactSecretTokens(lastError.message, [token]));
    }
    throw new Error("Failed to read branch reference on GitHub.");
}

async function commitSnapshotTreeToGithub(params: {
    token: string;
    repoFullName: string;
    branch: string;
    parentSha: string;
    baseTreeSha?: string;
    fileEntries: Array<[string, string]>;
    message: string;
}): Promise<string> {
    const { token, repoFullName, branch, parentSha, baseTreeSha, fileEntries, message } = params;

    const treeEntries: Array<{
        path: string;
        mode: "100644";
        type: "blob";
        sha: string;
    }> = [];

    for (let i = 0; i < fileEntries.length; i += GITHUB_BATCH_SIZE) {
        const batch = fileEntries.slice(i, i + GITHUB_BATCH_SIZE);
        const blobs = await Promise.all(
            batch.map(async ([filePath, content]) => {
                const blob = await githubRequest<GithubShaResponse>(
                    `https://api.github.com/repos/${repoFullName}/git/blobs`,
                    token,
                    {
                        method: "POST",
                        body: JSON.stringify({
                            content,
                            encoding: "utf-8",
                        }),
                    },
                );
                return {
                    path: filePath,
                    mode: "100644" as const,
                    type: "blob" as const,
                    sha: blob.sha,
                };
            }),
        );
        treeEntries.push(...blobs);
    }

    const newTree = await githubRequest<GithubShaResponse>(
        `https://api.github.com/repos/${repoFullName}/git/trees`,
        token,
        {
            method: "POST",
            body: JSON.stringify({
                ...(baseTreeSha ? { base_tree: baseTreeSha } : {}),
                tree: treeEntries,
            }),
        },
    );

    const newCommit = await githubRequest<GithubShaResponse>(
        `https://api.github.com/repos/${repoFullName}/git/commits`,
        token,
        {
            method: "POST",
            body: JSON.stringify({
                message,
                tree: newTree.sha,
                parents: [parentSha],
            }),
        },
    );

    await githubRequest<GithubRefResponse>(
        `https://api.github.com/repos/${repoFullName}/git/refs/heads/${encodeGithubRefBranch(branch)}`,
        token,
        {
            method: "PATCH",
            body: JSON.stringify({
                sha: newCommit.sha,
                force: false,
            }),
        },
    );

    return newCommit.sha;
}

async function vercelFetchRaw(
    url: string,
    token: string,
    init: RequestInit = {},
    secrets: string[] = [],
): Promise<Response> {
    try {
        return await fetch(url, {
            ...init,
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
                ...(init.headers ?? {}),
            },
            cache: "no-store",
        });
    } catch (error) {
        const raw = error instanceof Error ? error.message : "Vercel API request failed";
        throw new Error(redactSecretTokens(raw, [token, ...secrets]));
    }
}

async function parseVercelError(
    res: Response,
    fallback: string,
    secrets: string[],
): Promise<string> {
    try {
        const payload = (await res.json()) as VercelErrorResponse;
        if (payload?.error?.message) {
            return redactSecretTokens(payload.error.message, secrets);
        }
    } catch {
        // Ignore JSON parse failures and use fallback.
    }
    return redactSecretTokens(`${fallback} (HTTP ${res.status})`, secrets);
}

/**
 * Creates a new GitHub repository and pushes all project files in a single
 * atomic commit using the GitHub Git Data API.
 * The supplied token is used in-memory for this request only and never logged.
 */
export async function pushFilesToGithub({
    token,
    repoName,
    isPrivate,
    files,
    description,
}: PushFilesToGithubParams): Promise<{
    url: string;
    repoFullName: string;
    branch: string;
    commitSha: string;
}> {
    const cleanToken = token.trim();
    if (!cleanToken) {
        throw new Error("A GitHub Personal Access Token is required.");
    }

    const validRepoName = validateRepoName(repoName);
    const fileEntries = sanitizeFiles(files);

    // 1. Create repository with an initial commit so Git Data API refs exist.
    const repo = await githubRequest<GithubRepoResponse>(
        "https://api.github.com/user/repos",
        cleanToken,
        {
            method: "POST",
            body: JSON.stringify({
                name: validRepoName,
                private: isPrivate,
                description: description?.trim() || "Built with Nova",
                auto_init: true,
            }),
        },
    );

    const defaultBranch = repo.default_branch || "main";

    // 2. Read base commit and base tree on default branch.
    const ref = await getBranchRefWithRetry(repo.full_name, defaultBranch, cleanToken);
    const baseCommitSha = ref.object.sha;

    const baseCommit = await githubRequest<GithubCommitResponse>(
        `https://api.github.com/repos/${repo.full_name}/git/commits/${baseCommitSha}`,
        cleanToken,
        { method: "GET" },
    );

    // 3. Create blobs, tree, commit, and update branch ref.
    const commitSha = await commitSnapshotTreeToGithub({
        token: cleanToken,
        repoFullName: repo.full_name,
        branch: defaultBranch,
        parentSha: baseCommitSha,
        baseTreeSha: baseCommit.tree.sha,
        fileEntries,
        message: "Initial commit from Nova",
    });

    return {
        url: repo.html_url,
        repoFullName: repo.full_name,
        branch: defaultBranch,
        commitSha,
    };
}

/**
 * Commits the current snapshot of project files to an existing linked GitHub repository
 * without `base_tree`, ensuring deleted files are reflected cleanly.
 */
export async function commitFilesToGithubRepo({
    token,
    repoFullName,
    branch,
    files,
    message,
}: CommitFilesToGithubRepoParams): Promise<{
    url: string;
    commitSha: string;
    repoFullName: string;
    branch: string;
}> {
    const cleanToken = token.trim();
    if (!cleanToken) {
        throw new Error("A GitHub Personal Access Token is required.");
    }

    const validRepoFullName = validateRepoFullName(repoFullName);
    const validBranch = validateBranchName(branch);
    const fileEntries = sanitizeFiles(files);
    const cleanMessage = message.trim() || "Sync from Nova";

    const ref = await githubRequest<GithubRefResponse>(
        `https://api.github.com/repos/${validRepoFullName}/git/ref/heads/${encodeGithubRefBranch(validBranch)}`,
        cleanToken,
        { method: "GET" },
    );
    const parentSha = ref.object.sha;

    // Verify parent commit exists on GitHub before creating snapshot tree.
    await githubRequest<GithubCommitResponse>(
        `https://api.github.com/repos/${validRepoFullName}/git/commits/${parentSha}`,
        cleanToken,
        { method: "GET" },
    );

    const commitSha = await commitSnapshotTreeToGithub({
        token: cleanToken,
        repoFullName: validRepoFullName,
        branch: validBranch,
        parentSha,
        fileEntries,
        message: cleanMessage,
    });

    return {
        url: `https://github.com/${validRepoFullName}`,
        commitSha,
        repoFullName: validRepoFullName,
        branch: validBranch,
    };
}

/**
 * Pulls the latest source files from an existing GitHub repository branch,
 * skipping ignored directories, `.env*` files, binaries, and oversized files.
 */
export async function pullFilesFromGithubRepo({
    token,
    repoFullName,
    branch,
}: PullFilesFromGithubRepoParams): Promise<{
    files: Record<string, string>;
    commitSha: string;
    skipped: number;
}> {
    const cleanToken = token.trim();
    if (!cleanToken) {
        throw new Error("A GitHub Personal Access Token is required.");
    }

    const validRepoFullName = validateRepoFullName(repoFullName);
    const validBranch = validateBranchName(branch);

    const ref = await githubRequest<GithubRefResponse>(
        `https://api.github.com/repos/${validRepoFullName}/git/ref/heads/${encodeGithubRefBranch(validBranch)}`,
        cleanToken,
        { method: "GET" },
    );
    const commitSha = ref.object.sha;

    const treeResponse = await githubRequest<GithubTreeResponse>(
        `https://api.github.com/repos/${validRepoFullName}/git/trees/${commitSha}?recursive=1`,
        cleanToken,
        { method: "GET" },
    );

    let preSkipped = 0;
    const candidateBlobs: Array<{ path: string; sha: string }> = [];

    for (const item of treeResponse.tree) {
        if (item.type !== "blob" || !item.path || !item.sha) continue;

        const normalizedPath = normalizeAllowedPullPath(item.path);
        if (!normalizedPath || (item.size ?? 0) > MAX_PULLED_FILE_BYTES) {
            preSkipped++;
            continue;
        }

        candidateBlobs.push({ path: normalizedPath, sha: item.sha });
    }

    if (candidateBlobs.length > MAX_PULLED_FILES) {
        preSkipped += candidateBlobs.length - MAX_PULLED_FILES;
        candidateBlobs.length = MAX_PULLED_FILES;
    }

    const fetchedEntries: Array<{ path: string; content: string }> = [];

    for (let i = 0; i < candidateBlobs.length; i += GITHUB_BATCH_SIZE) {
        const batch = candidateBlobs.slice(i, i + GITHUB_BATCH_SIZE);
        const contents = await Promise.all(
            batch.map(async (blob) => {
                const payload = await githubRequest<GithubBlobResponse>(
                    `https://api.github.com/repos/${validRepoFullName}/git/blobs/${blob.sha}`,
                    cleanToken,
                    { method: "GET" },
                );

                let text = "";
                if (typeof payload.content === "string") {
                    if (payload.encoding === "utf-8") {
                        text = payload.content;
                    } else {
                        const buf = Buffer.from(payload.content, "base64");
                        text = buf.includes(0) ? "\u0000" : buf.toString("utf8");
                    }
                }
                return { path: blob.path, content: text };
            }),
        );
        fetchedEntries.push(...contents);
    }

    const sanitized = sanitizePulledFiles(fetchedEntries);
    return {
        files: sanitized.files,
        commitSha,
        skipped: preSkipped + sanitized.skipped,
    };
}

/**
 * Deploys project files directly to Vercel using the v13 deployments API.
 * The supplied token is used in-memory for this request only and never logged.
 */
export async function deployFilesToVercel({
    token,
    projectName,
    files,
}: DeployFilesToVercelParams): Promise<{
    url: string;
    projectId?: string;
    projectName: string;
}> {
    const cleanToken = token.trim();
    if (!cleanToken) {
        throw new Error("A Vercel Access Token is required.");
    }

    const validProjectName = validateVercelProjectName(projectName);
    const fileEntries = sanitizeFiles(files);

    const res = await vercelFetchRaw(
        "https://api.vercel.com/v13/deployments",
        cleanToken,
        {
            method: "POST",
            body: JSON.stringify({
                name: validProjectName,
                files: fileEntries.map(([file, data]) => ({ file, data })),
                projectSettings: {
                    framework: "nextjs",
                },
            }),
        },
    );

    let payload: VercelDeploymentResponse | null = null;
    try {
        payload = (await res.json()) as VercelDeploymentResponse;
    } catch {
        payload = null;
    }

    if (!res.ok) {
        const rawMessage =
            payload?.error?.message ||
            `Vercel deployment failed (HTTP ${res.status})`;
        throw new Error(redactSecretTokens(rawMessage, [cleanToken]));
    }

    if (!payload?.url) {
        throw new Error("Vercel did not return a deployment URL.");
    }

    const deploymentUrl = payload.url.startsWith("https://")
        ? payload.url
        : `https://${payload.url}`;

    return {
        url: deploymentUrl,
        ...(payload.projectId ? { projectId: payload.projectId } : {}),
        projectName: validProjectName,
    };
}

/**
 * Upserts non-empty project environment variables into Vercel for production and preview targets.
 */
export async function syncEnvVarsToVercel({
    token,
    projectIdOrName,
    envVars,
}: SyncEnvVarsToVercelParams): Promise<{ synced: number }> {
    const cleanToken = token.trim();
    if (!cleanToken) {
        throw new Error("A Vercel Access Token is required.");
    }

    const targetProject = projectIdOrName.trim();
    if (!targetProject) {
        throw new Error("A Vercel project ID or name is required.");
    }

    const entries = Object.entries(envVars).filter(
        ([key, value]) => key.trim().length > 0 && typeof value === "string" && value.length > 0,
    );
    if (entries.length === 0) {
        return { synced: 0 };
    }

    const secretValues = entries.map(([, value]) => value);
    const endpoint = `https://api.vercel.com/v10/projects/${encodeURIComponent(targetProject)}/env?upsert=true`;
    let synced = 0;

    for (let i = 0; i < entries.length; i += VERCEL_ENV_BATCH_SIZE) {
        const batch = entries.slice(i, i + VERCEL_ENV_BATCH_SIZE);
        await Promise.all(
            batch.map(async ([key, value]) => {
                const res = await vercelFetchRaw(
                    endpoint,
                    cleanToken,
                    {
                        method: "POST",
                        body: JSON.stringify({
                            key: key.trim(),
                            value,
                            type: "encrypted",
                            target: ["production", "preview"],
                        }),
                    },
                    secretValues,
                );

                if (!res.ok) {
                    const message = await parseVercelError(
                        res,
                        `Failed to sync environment variable ${key}`,
                        [cleanToken, ...secretValues],
                    );
                    throw new Error(message);
                }

                synced++;
            }),
        );
    }

    return { synced };
}

/**
 * Attaches a custom domain to a Vercel project and returns verification and DNS guidance.
 */
export async function addCustomDomainToVercel({
    token,
    projectIdOrName,
    domain,
}: AddCustomDomainToVercelParams): Promise<{
    domain: string;
    verified: boolean;
    dnsRecords: DnsRecordGuidance[];
}> {
    const cleanToken = token.trim();
    if (!cleanToken) {
        throw new Error("A Vercel Access Token is required.");
    }

    const targetProject = projectIdOrName.trim();
    if (!targetProject) {
        throw new Error("A Vercel project ID or name is required.");
    }

    const validDomain = validateCustomDomain(domain);
    const encodedProject = encodeURIComponent(targetProject);

    const postRes = await vercelFetchRaw(
        `https://api.vercel.com/v10/projects/${encodedProject}/domains`,
        cleanToken,
        {
            method: "POST",
            body: JSON.stringify({ name: validDomain }),
        },
    );

    let payload: VercelDomainResponse | null = null;

    if (postRes.status === 409) {
        const getRes = await vercelFetchRaw(
            `https://api.vercel.com/v9/projects/${encodedProject}/domains/${encodeURIComponent(validDomain)}`,
            cleanToken,
            { method: "GET" },
        );

        if (getRes.ok) {
            try {
                payload = (await getRes.json()) as VercelDomainResponse;
            } catch {
                payload = null;
            }
        } else {
            const conflictMessage = await parseVercelError(
                postRes,
                "Domain is already attached to another Vercel project",
                [cleanToken],
            );
            throw new Error(conflictMessage);
        }
    } else if (!postRes.ok) {
        const errorMessage = await parseVercelError(
            postRes,
            "Failed to attach custom domain on Vercel",
            [cleanToken],
        );
        throw new Error(errorMessage);
    } else {
        try {
            payload = (await postRes.json()) as VercelDomainResponse;
        } catch {
            payload = null;
        }
    }

    const resolvedDomain = (payload?.name || validDomain).toLowerCase();
    const verified = Boolean(payload?.verified);
    const dnsRecords: DnsRecordGuidance[] = [];

    if (Array.isArray(payload?.verification)) {
        for (const record of payload.verification) {
            if (record?.type && record?.domain && record?.value) {
                dnsRecords.push({
                    type: record.type.toUpperCase(),
                    name: record.domain,
                    value: record.value,
                });
            }
        }
    }

    if (!verified) {
        const hasRoutingRecord = dnsRecords.some(
            (record) => record.type === "A" || record.type === "CNAME",
        );
        if (!hasRoutingRecord) {
            const apexName = payload?.apexName?.toLowerCase();
            const isApex = apexName
                ? apexName === resolvedDomain
                : resolvedDomain.split(".").length === 2;

            if (isApex) {
                dnsRecords.push({
                    type: "A",
                    name: "@",
                    value: "76.76.21.21",
                });
            } else {
                const subLabel =
                    apexName && resolvedDomain.endsWith(`.${apexName}`)
                        ? resolvedDomain.slice(0, resolvedDomain.length - apexName.length - 1)
                        : resolvedDomain.split(".")[0] || "@";
                dnsRecords.push({
                    type: "CNAME",
                    name: subLabel,
                    value: "cname.vercel-dns.com",
                });
            }
        }
    }

    return {
        domain: resolvedDomain,
        verified,
        dnsRecords,
    };
}
