"use client";

import { useEffect, useMemo, useState } from "react";
import {
    CheckIcon,
    CopyIcon,
    ExternalLinkIcon,
    GlobeIcon,
    Loader2Icon,
    LockIcon,
    Share2Icon,
    UploadCloudIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export interface PublishDialogProps {
    projectId: string;
    projectName: string;
    fragmentId: string | null;
    initialIsPublic: boolean;
    initialShareSlug: string | null;
    onPushGithub: (input: {
        projectId: string;
        fragmentId: string;
        repoName: string;
        isPrivate: boolean;
        token: string;
    }) => Promise<{ url: string }>;
    onDeployVercel: (input: {
        projectId: string;
        fragmentId: string;
        projectName: string;
        token: string;
    }) => Promise<{ url: string }>;
    onToggleShare: (input: {
        projectId: string;
        isPublic: boolean;
    }) => Promise<{ isPublic: boolean; shareSlug: string | null }>;
}

function toKebabName(name: string): string {
    const cleaned = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 60)
        .replace(/-+$/g, "");
    return cleaned || "nova-app";
}

const tabTriggerClass =
    "h-8 flex-1 rounded-full border-0 px-3 text-xs font-medium text-muted-foreground shadow-none focus-visible:ring-2 focus-visible:ring-ring data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-[0_1px_3px_rgba(11,27,51,.14)] dark:text-muted-foreground dark:data-[state=active]:bg-card dark:data-[state=active]:text-foreground";

export function PublishDialog({
    projectId,
    projectName,
    fragmentId,
    initialIsPublic,
    initialShareSlug,
    onPushGithub,
    onDeployVercel,
    onToggleShare,
}: PublishDialogProps) {
    const defaultSlugName = useMemo(() => toKebabName(projectName), [projectName]);

    const [open, setOpen] = useState(false);

    // Share tab state
    const [isPublic, setIsPublic] = useState(initialIsPublic);
    const [shareSlug, setShareSlug] = useState<string | null>(initialShareSlug);
    const [sharePending, setSharePending] = useState(false);
    const [shareError, setShareError] = useState<string | null>(null);
    const [copiedShareUrl, setCopiedShareUrl] = useState(false);

    // GitHub tab state
    const [repoName, setRepoName] = useState(defaultSlugName);
    const [isPrivate, setIsPrivate] = useState(true);
    const [githubToken, setGithubToken] = useState("");
    const [githubPending, setGithubPending] = useState(false);
    const [githubError, setGithubError] = useState<string | null>(null);
    const [githubUrl, setGithubUrl] = useState<string | null>(null);

    // Vercel tab state
    const [vercelProjectName, setVercelProjectName] = useState(defaultSlugName);
    const [vercelToken, setVercelToken] = useState("");
    const [vercelPending, setVercelPending] = useState(false);
    const [vercelError, setVercelError] = useState<string | null>(null);
    const [vercelUrl, setVercelUrl] = useState<string | null>(null);

    useEffect(() => {
        setIsPublic(initialIsPublic);
    }, [initialIsPublic]);

    useEffect(() => {
        setShareSlug(initialShareSlug);
    }, [initialShareSlug]);

    const sharePath = shareSlug ? `/share/${shareSlug}` : null;
    const shareUrl =
        sharePath && typeof window !== "undefined"
            ? `${window.location.origin}${sharePath}`
            : sharePath;

    const handleOpenChange = (nextOpen: boolean) => {
        setOpen(nextOpen);
        if (!nextOpen) {
            // Clear sensitive tokens from memory when dialog closes.
            setGithubToken("");
            setVercelToken("");
        }
    };

    const handleToggleShare = async (checked: boolean) => {
        setShareError(null);
        setSharePending(true);
        try {
            const result = await onToggleShare({
                projectId,
                isPublic: checked,
            });
            setIsPublic(result.isPublic);
            setShareSlug(result.shareSlug);
        } catch (error) {
            setShareError(
                error instanceof Error ? error.message : "Failed to update sharing settings.",
            );
        } finally {
            setSharePending(false);
        }
    };

    const handleCopyShareUrl = async () => {
        if (!shareUrl) return;
        try {
            await navigator.clipboard.writeText(shareUrl);
            setCopiedShareUrl(true);
            setTimeout(() => setCopiedShareUrl(false), 2000);
        } catch {
            setShareError("Could not copy link to clipboard.");
        }
    };

    const handleGithubSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (!fragmentId) return;

        setGithubError(null);
        setGithubUrl(null);
        setGithubPending(true);
        try {
            const result = await onPushGithub({
                projectId,
                fragmentId,
                repoName: repoName.trim(),
                isPrivate,
                token: githubToken,
            });
            setGithubUrl(result.url);
            setGithubToken("");
        } catch (error) {
            setGithubError(
                error instanceof Error ? error.message : "Failed to push to GitHub.",
            );
        } finally {
            setGithubPending(false);
        }
    };

    const handleVercelSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (!fragmentId) return;

        setVercelError(null);
        setVercelUrl(null);
        setVercelPending(true);
        try {
            const result = await onDeployVercel({
                projectId,
                fragmentId,
                projectName: vercelProjectName.trim().toLowerCase(),
                token: vercelToken,
            });
            setVercelUrl(result.url);
            setVercelToken("");
        } catch (error) {
            setVercelError(
                error instanceof Error ? error.message : "Failed to deploy to Vercel.",
            );
        } finally {
            setVercelPending(false);
        }
    };

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogTrigger asChild>
                <button
                    type="button"
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                    <UploadCloudIcon className="size-3.5" aria-hidden />
                    Publish
                </button>
            </DialogTrigger>

            <DialogContent className="rounded-2xl border-border bg-card p-6 sm:max-w-md">
                <DialogHeader>
                    <DialogTitle className="text-base font-semibold tracking-tight text-foreground">
                        Publish project
                    </DialogTitle>
                    <DialogDescription className="text-xs text-muted-foreground">
                        Share a read-only link, push your code to GitHub, or deploy directly to Vercel.
                    </DialogDescription>
                </DialogHeader>

                <Tabs defaultValue="share" className="mt-1 flex flex-col gap-4">
                    <TabsList
                        aria-label="Publish destinations"
                        className="h-auto w-full gap-1 rounded-full bg-[color-mix(in_srgb,var(--foreground)_7%,transparent)] p-1"
                    >
                        <TabsTrigger value="share" className={tabTriggerClass}>
                            Share
                        </TabsTrigger>
                        <TabsTrigger value="github" className={tabTriggerClass}>
                            GitHub
                        </TabsTrigger>
                        <TabsTrigger value="vercel" className={tabTriggerClass}>
                            Vercel
                        </TabsTrigger>
                    </TabsList>

                    {/* Share Tab */}
                    <TabsContent value="share" className="m-0 flex flex-col gap-4">
                        <div className="flex items-start justify-between gap-4 rounded-xl border border-border bg-muted/40 p-3.5">
                            <div className="flex flex-col gap-1">
                                <Label
                                    htmlFor="share-public-toggle"
                                    className="flex items-center gap-1.5 text-sm font-medium text-foreground"
                                >
                                    <GlobeIcon className="size-3.5 text-muted-foreground" aria-hidden />
                                    Public read-only link
                                </Label>
                                <p className="text-xs text-muted-foreground">
                                    Anyone with the link can inspect the preview and source code. Your chat stays private.
                                </p>
                            </div>
                            <Switch
                                id="share-public-toggle"
                                checked={isPublic}
                                disabled={sharePending}
                                onCheckedChange={handleToggleShare}
                                aria-label="Enable public read-only link"
                            />
                        </div>

                        {isPublic && shareUrl && (
                            <div className="flex flex-col gap-2">
                                <Label htmlFor="share-url-input" className="text-xs font-medium text-muted-foreground">
                                    Shareable URL
                                </Label>
                                <div className="flex items-center gap-2">
                                    <Input
                                        id="share-url-input"
                                        readOnly
                                        value={shareUrl}
                                        className="h-9 rounded-xl bg-muted/50 font-mono text-xs"
                                    />
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        onClick={handleCopyShareUrl}
                                        className="h-9 shrink-0 rounded-xl px-3 text-xs"
                                    >
                                        {copiedShareUrl ? (
                                            <>
                                                <CheckIcon className="size-3.5" aria-hidden />
                                                Copied
                                            </>
                                        ) : (
                                            <>
                                                <CopyIcon className="size-3.5" aria-hidden />
                                                Copy
                                            </>
                                        )}
                                    </Button>
                                </div>
                                <a
                                    href={sharePath ?? "#"}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex w-fit items-center gap-1 text-xs font-medium text-foreground underline underline-offset-4 hover:text-muted-foreground"
                                >
                                    <Share2Icon className="size-3" aria-hidden />
                                    Open shared page
                                    <ExternalLinkIcon className="size-3" aria-hidden />
                                </a>
                            </div>
                        )}

                        {shareError && (
                            <p role="alert" className="text-xs text-destructive">
                                {shareError}
                            </p>
                        )}
                    </TabsContent>

                    {/* GitHub Tab */}
                    <TabsContent value="github" className="m-0">
                        <form onSubmit={handleGithubSubmit} className="flex flex-col gap-3.5">
                            {!fragmentId && (
                                <p className="rounded-xl border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                                    Build a version of your app before pushing to GitHub.
                                </p>
                            )}

                            <div className="flex flex-col gap-1.5">
                                <Label htmlFor="github-repo-name" className="text-xs font-medium">
                                    Repository name
                                </Label>
                                <Input
                                    id="github-repo-name"
                                    value={repoName}
                                    onChange={(e) => setRepoName(e.target.value)}
                                    placeholder="my-nova-app"
                                    required
                                    disabled={githubPending || !fragmentId}
                                    className="h-9 rounded-xl text-sm"
                                />
                            </div>

                            <div className="flex items-center gap-2">
                                <Checkbox
                                    id="github-private-repo"
                                    checked={isPrivate}
                                    onCheckedChange={(checked) => setIsPrivate(checked === true)}
                                    disabled={githubPending || !fragmentId}
                                />
                                <Label
                                    htmlFor="github-private-repo"
                                    className="text-xs font-normal text-foreground"
                                >
                                    Create as private repository
                                </Label>
                            </div>

                            <div className="flex flex-col gap-1.5">
                                <Label htmlFor="github-pat" className="text-xs font-medium">
                                    Personal access token
                                </Label>
                                <Input
                                    id="github-pat"
                                    type="password"
                                    autoComplete="off"
                                    value={githubToken}
                                    onChange={(e) => setGithubToken(e.target.value)}
                                    placeholder="ghp_... or github_pat_..."
                                    required
                                    disabled={githubPending || !fragmentId}
                                    className="h-9 rounded-xl font-mono text-xs"
                                />
                                <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                                    <LockIcon className="size-3 shrink-0" aria-hidden />
                                    Used once, never stored. Requires repo creation permission.
                                </p>
                            </div>

                            {githubError && (
                                <p role="alert" className="text-xs text-destructive">
                                    {githubError}
                                </p>
                            )}

                            {githubUrl && (
                                <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/40 px-3 py-2.5 text-xs">
                                    <span className="truncate font-medium text-foreground">
                                        Repository created
                                    </span>
                                    <a
                                        href={githubUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex shrink-0 items-center gap-1 font-medium text-foreground underline underline-offset-4 hover:text-muted-foreground"
                                    >
                                        Open on GitHub
                                        <ExternalLinkIcon className="size-3" aria-hidden />
                                    </a>
                                </div>
                            )}

                            <Button
                                type="submit"
                                disabled={
                                    githubPending ||
                                    !fragmentId ||
                                    !repoName.trim() ||
                                    !githubToken.trim()
                                }
                                className="mt-1 h-9 w-full rounded-full text-xs font-medium"
                            >
                                {githubPending ? (
                                    <>
                                        <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                                        Pushing to GitHub…
                                    </>
                                ) : (
                                    "Push to GitHub"
                                )}
                            </Button>
                        </form>
                    </TabsContent>

                    {/* Vercel Tab */}
                    <TabsContent value="vercel" className="m-0">
                        <form onSubmit={handleVercelSubmit} className="flex flex-col gap-3.5">
                            {!fragmentId && (
                                <p className="rounded-xl border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                                    Build a version of your app before deploying to Vercel.
                                </p>
                            )}

                            <div className="flex flex-col gap-1.5">
                                <Label htmlFor="vercel-project-name" className="text-xs font-medium">
                                    Project name
                                </Label>
                                <Input
                                    id="vercel-project-name"
                                    value={vercelProjectName}
                                    onChange={(e) => setVercelProjectName(e.target.value)}
                                    placeholder="my-nova-app"
                                    required
                                    disabled={vercelPending || !fragmentId}
                                    className="h-9 rounded-xl text-sm"
                                />
                                <p className="text-[11px] text-muted-foreground">
                                    Lowercase letters, numbers, and hyphens only.
                                </p>
                            </div>

                            <div className="flex flex-col gap-1.5">
                                <Label htmlFor="vercel-token" className="text-xs font-medium">
                                    Vercel access token
                                </Label>
                                <Input
                                    id="vercel-token"
                                    type="password"
                                    autoComplete="off"
                                    value={vercelToken}
                                    onChange={(e) => setVercelToken(e.target.value)}
                                    placeholder="Enter Vercel token"
                                    required
                                    disabled={vercelPending || !fragmentId}
                                    className="h-9 rounded-xl font-mono text-xs"
                                />
                                <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                                    <LockIcon className="size-3 shrink-0" aria-hidden />
                                    Used once, never stored.
                                </p>
                            </div>

                            {vercelError && (
                                <p role="alert" className="text-xs text-destructive">
                                    {vercelError}
                                </p>
                            )}

                            {vercelUrl && (
                                <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/40 px-3 py-2.5 text-xs">
                                    <span className="truncate font-medium text-foreground">
                                        Deployment started
                                    </span>
                                    <a
                                        href={vercelUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex shrink-0 items-center gap-1 font-medium text-foreground underline underline-offset-4 hover:text-muted-foreground"
                                    >
                                        Open live URL
                                        <ExternalLinkIcon className="size-3" aria-hidden />
                                    </a>
                                </div>
                            )}

                            <Button
                                type="submit"
                                disabled={
                                    vercelPending ||
                                    !fragmentId ||
                                    !vercelProjectName.trim() ||
                                    !vercelToken.trim()
                                }
                                className="mt-1 h-9 w-full rounded-full text-xs font-medium"
                            >
                                {vercelPending ? (
                                    <>
                                        <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                                        Deploying to Vercel…
                                    </>
                                ) : (
                                    "Deploy to Vercel"
                                )}
                            </Button>
                        </form>
                    </TabsContent>
                </Tabs>
            </DialogContent>
        </Dialog>
    );
}
