import "server-only";
import { isEnvFilePath } from "@/lib/env-filter";

export const GITHUB_REPO_NAME_REGEX = /^[a-zA-Z0-9._-]+$/;
export const VERCEL_PROJECT_NAME_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,98}[a-z0-9])?$/;

export interface PushFilesToGithubParams {
    token: string;
    repoName: string;
    isPrivate: boolean;
    files: Record<string, string>;
    description?: string;
}

export interface DeployFilesToVercelParams {
    token: string;
    projectName: string;
    files: Record<string, string>;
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

interface VercelDeploymentResponse {
    url?: string;
    error?: {
        message?: string;
        code?: string;
    };
}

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
    const res = await fetch(url, {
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

    if (!res.ok) {
        const message = await parseGithubError(res, "GitHub API request failed");
        throw new Error(message);
    }

    return (await res.json()) as T;
}

async function getBranchRefWithRetry(
    fullName: string,
    branch: string,
    token: string,
): Promise<GithubRefResponse> {
    const url = `https://api.github.com/repos/${fullName}/git/ref/heads/${encodeURIComponent(branch)}`;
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

    throw lastError instanceof Error
        ? lastError
        : new Error("Failed to read default branch reference on GitHub.");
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
}: PushFilesToGithubParams): Promise<{ url: string }> {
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

    // 3. Create blobs in bounded parallel batches.
    const treeEntries: Array<{
        path: string;
        mode: "100644";
        type: "blob";
        sha: string;
    }> = [];

    const BATCH_SIZE = 10;
    for (let i = 0; i < fileEntries.length; i += BATCH_SIZE) {
        const batch = fileEntries.slice(i, i + BATCH_SIZE);
        const blobs = await Promise.all(
            batch.map(async ([filePath, content]) => {
                const blob = await githubRequest<GithubShaResponse>(
                    `https://api.github.com/repos/${repo.full_name}/git/blobs`,
                    cleanToken,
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

    // 4. Create a new Git tree with all files.
    const newTree = await githubRequest<GithubShaResponse>(
        `https://api.github.com/repos/${repo.full_name}/git/trees`,
        cleanToken,
        {
            method: "POST",
            body: JSON.stringify({
                base_tree: baseCommit.tree.sha,
                tree: treeEntries,
            }),
        },
    );

    // 5. Create a single commit pointing to the new tree.
    const newCommit = await githubRequest<GithubShaResponse>(
        `https://api.github.com/repos/${repo.full_name}/git/commits`,
        cleanToken,
        {
            method: "POST",
            body: JSON.stringify({
                message: "Initial commit from Nova",
                tree: newTree.sha,
                parents: [baseCommitSha],
            }),
        },
    );

    // 6. Fast-forward the default branch ref to the new commit.
    await githubRequest<GithubRefResponse>(
        `https://api.github.com/repos/${repo.full_name}/git/refs/heads/${encodeURIComponent(defaultBranch)}`,
        cleanToken,
        {
            method: "PATCH",
            body: JSON.stringify({
                sha: newCommit.sha,
                force: false,
            }),
        },
    );

    return { url: repo.html_url };
}

/**
 * Deploys project files directly to Vercel using the v13 deployments API.
 * The supplied token is used in-memory for this request only and never logged.
 */
export async function deployFilesToVercel({
    token,
    projectName,
    files,
}: DeployFilesToVercelParams): Promise<{ url: string }> {
    const cleanToken = token.trim();
    if (!cleanToken) {
        throw new Error("A Vercel Access Token is required.");
    }

    const validProjectName = validateVercelProjectName(projectName);
    const fileEntries = sanitizeFiles(files);

    const res = await fetch("https://api.vercel.com/v13/deployments", {
        method: "POST",
        headers: {
            Authorization: `Bearer ${cleanToken}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify({
            name: validProjectName,
            files: fileEntries.map(([file, data]) => ({ file, data })),
            projectSettings: {
                framework: "nextjs",
            },
        }),
        cache: "no-store",
    });

    let payload: VercelDeploymentResponse | null = null;
    try {
        payload = (await res.json()) as VercelDeploymentResponse;
    } catch {
        payload = null;
    }

    if (!res.ok) {
        const message =
            payload?.error?.message ||
            `Vercel deployment failed (HTTP ${res.status})`;
        throw new Error(message);
    }

    if (!payload?.url) {
        throw new Error("Vercel did not return a deployment URL.");
    }

    const deploymentUrl = payload.url.startsWith("https://")
        ? payload.url
        : `https://${payload.url}`;

    return { url: deploymentUrl };
}
