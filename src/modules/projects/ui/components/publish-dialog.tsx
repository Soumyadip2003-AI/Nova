"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
    AlertCircleIcon,
    CheckIcon,
    CopyIcon,
    ExternalLinkIcon,
    GitBranchIcon,
    GlobeIcon,
    Loader2Icon,
    LockIcon,
    RefreshCcwIcon,
    Share2Icon,
    UnlinkIcon,
    UploadCloudIcon,
} from "lucide-react";
import { toast } from "sonner";
import { CUSTOM_DOMAIN_REGEX } from "@/lib/publish-helpers";
import { useTRPC } from "@/trpc/client";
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
}

interface DomainConfigResult {
    domain: string;
    verified: boolean;
    dnsRecords: Array<{ type: string; name: string; value: string }>;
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
}: PublishDialogProps) {
    const trpc = useTRPC();
    const queryClient = useQueryClient();
    const defaultSlugName = useMemo(() => toKebabName(projectName), [projectName]);

    const [open, setOpen] = useState(false);

    // Share tab state
    const [isPublic, setIsPublic] = useState(initialIsPublic);
    const [shareSlug, setShareSlug] = useState<string | null>(initialShareSlug);
    const [shareError, setShareError] = useState<string | null>(null);
    const [copiedShareUrl, setCopiedShareUrl] = useState(false);

    // GitHub tab state
    const [repoName, setRepoName] = useState(defaultSlugName);
    const [isPrivate, setIsPrivate] = useState(true);
    const [githubToken, setGithubToken] = useState("");
    const [rememberGithubToken, setRememberGithubToken] = useState(false);
    const [commitMessage, setCommitMessage] = useState("");
    const [githubError, setGithubError] = useState<string | null>(null);
    const [githubNotice, setGithubNotice] = useState<string | null>(null);

    // Vercel tab state
    const [vercelProjectName, setVercelProjectName] = useState(defaultSlugName);
    const [vercelToken, setVercelToken] = useState("");
    const [rememberVercelToken, setRememberVercelToken] = useState(false);
    const [syncSecrets, setSyncSecrets] = useState(false);
    const [vercelError, setVercelError] = useState<string | null>(null);
    const [vercelNotice, setVercelNotice] = useState<string | null>(null);
    const [domainInput, setDomainInput] = useState("");
    const [domainError, setDomainError] = useState<string | null>(null);
    const [domainResult, setDomainResult] = useState<DomainConfigResult | null>(null);
    const [copiedRecordValue, setCopiedRecordValue] = useState<string | null>(null);

    const syncQuery = useQuery({
        ...trpc.publish.getSyncStatus.queryOptions({ projectId }),
        enabled: open,
    });

    const toggleShareMutation = useMutation(
        trpc.publish.toggleShare.mutationOptions({
            onSuccess: (result) => {
                setIsPublic(result.isPublic);
                setShareSlug(result.shareSlug);
                setShareError(null);
                void queryClient.invalidateQueries(
                    trpc.projects.getOne.queryOptions({ id: projectId }),
                );
            },
            onError: (error) => {
                setShareError(error.message);
            },
        }),
    );

    const pushGithubMutation = useMutation(
        trpc.publish.syncPushGithub.mutationOptions({
            onSuccess: (result) => {
                setGithubToken("");
                setRememberGithubToken(false);
                setCommitMessage("");
                setGithubError(null);
                setGithubNotice(
                    `Synced ${result.repoFullName} (${result.commitSha.slice(0, 7)})`,
                );
                void queryClient.invalidateQueries({
                    queryKey: trpc.publish.getSyncStatus.queryKey({ projectId }),
                });
                void queryClient.invalidateQueries(
                    trpc.projects.getOne.queryOptions({ id: projectId }),
                );
                toast.success("Pushed snapshot to GitHub");
            },
            onError: (error) => {
                setGithubError(error.message);
            },
        }),
    );

    const pullGithubMutation = useMutation(
        trpc.publish.syncPullGithub.mutationOptions({
            onSuccess: async (result) => {
                setGithubToken("");
                setGithubError(null);
                const skippedSuffix =
                    result.skipped > 0 ? ` · ${result.skipped} ignored/binary skipped` : "";
                setGithubNotice(
                    `Pulled ${result.fileCount} files (${result.commitSha.slice(0, 7)})${skippedSuffix}`,
                );
                await Promise.all([
                    queryClient.invalidateQueries({
                        queryKey: trpc.messages.getMany.queryKey({ projectId }),
                    }),
                    queryClient.invalidateQueries({
                        queryKey: trpc.publish.getSyncStatus.queryKey({ projectId }),
                    }),
                    queryClient.invalidateQueries(
                        trpc.projects.getOne.queryOptions({ id: projectId }),
                    ),
                ]);
                toast.success("Pulled latest version from GitHub");
            },
            onError: (error) => {
                setGithubError(error.message);
            },
        }),
    );

    const disconnectGithubMutation = useMutation(
        trpc.publish.disconnectGithub.mutationOptions({
            onSuccess: () => {
                setGithubToken("");
                setRememberGithubToken(false);
                setCommitMessage("");
                setGithubError(null);
                setGithubNotice(null);
                void queryClient.invalidateQueries({
                    queryKey: trpc.publish.getSyncStatus.queryKey({ projectId }),
                });
                void queryClient.invalidateQueries(
                    trpc.projects.getOne.queryOptions({ id: projectId }),
                );
                toast.success("GitHub repository disconnected");
            },
            onError: (error) => {
                setGithubError(error.message);
            },
        }),
    );

    const deployVercelMutation = useMutation(
        trpc.publish.syncDeployVercel.mutationOptions({
            onSuccess: (result) => {
                setVercelToken("");
                setRememberVercelToken(false);
                setVercelError(null);
                const parts = [`Deployed ${result.projectName}`];
                if (result.syncedSecrets > 0) {
                    parts.push(
                        `${result.syncedSecrets} secret${result.syncedSecrets === 1 ? "" : "s"} synced`,
                    );
                }
                if (result.syncSecretsWarning) {
                    parts.push(`secrets warning: ${result.syncSecretsWarning}`);
                }
                setVercelNotice(parts.join(" · "));
                void queryClient.invalidateQueries({
                    queryKey: trpc.publish.getSyncStatus.queryKey({ projectId }),
                });
                void queryClient.invalidateQueries(
                    trpc.projects.getOne.queryOptions({ id: projectId }),
                );
                toast.success("Vercel deployment started");
            },
            onError: (error) => {
                setVercelError(error.message);
            },
        }),
    );

    const customDomainMutation = useMutation(
        trpc.publish.setCustomDomain.mutationOptions({
            onSuccess: (result) => {
                setVercelToken("");
                setDomainError(null);
                setDomainInput(result.domain);
                setDomainResult(result);
                void queryClient.invalidateQueries({
                    queryKey: trpc.publish.getSyncStatus.queryKey({ projectId }),
                });
                void queryClient.invalidateQueries(
                    trpc.projects.getOne.queryOptions({ id: projectId }),
                );
                toast.success(
                    result.verified
                        ? `Domain ${result.domain} verified`
                        : `Domain ${result.domain} added — configure DNS below`,
                );
            },
            onError: (error) => {
                setDomainError(error.message);
            },
        }),
    );

    const disconnectVercelMutation = useMutation(
        trpc.publish.disconnectVercel.mutationOptions({
            onSuccess: () => {
                setVercelToken("");
                setRememberVercelToken(false);
                setVercelError(null);
                setVercelNotice(null);
                setDomainInput("");
                setDomainError(null);
                setDomainResult(null);
                void queryClient.invalidateQueries({
                    queryKey: trpc.publish.getSyncStatus.queryKey({ projectId }),
                });
                void queryClient.invalidateQueries(
                    trpc.projects.getOne.queryOptions({ id: projectId }),
                );
                toast.success("Vercel project disconnected");
            },
            onError: (error) => {
                setVercelError(error.message);
            },
        }),
    );

    useEffect(() => {
        setIsPublic(initialIsPublic);
    }, [initialIsPublic]);

    useEffect(() => {
        setShareSlug(initialShareSlug);
    }, [initialShareSlug]);

    const savedCustomDomain = syncQuery.data?.vercel.customDomain;
    useEffect(() => {
        if (open && savedCustomDomain && !domainInput) {
            setDomainInput(savedCustomDomain);
        }
    }, [open, savedCustomDomain, domainInput]);

    const sharePath = shareSlug ? `/share/${shareSlug}` : null;
    const shareUrl =
        sharePath && typeof window !== "undefined"
            ? `${window.location.origin}${sharePath}`
            : sharePath;

    const canRememberTokens = syncQuery.data?.canRememberTokens ?? false;
    const githubStatus = syncQuery.data?.github;
    const vercelStatus = syncQuery.data?.vercel;

    const githubBusy =
        pushGithubMutation.isPending ||
        pullGithubMutation.isPending ||
        disconnectGithubMutation.isPending;

    const vercelBusy =
        deployVercelMutation.isPending ||
        customDomainMutation.isPending ||
        disconnectVercelMutation.isPending;

    const handleOpenChange = (nextOpen: boolean) => {
        setOpen(nextOpen);
        if (!nextOpen) {
            // Clear sensitive tokens and transient errors from memory when dialog closes.
            setGithubToken("");
            setVercelToken("");
            setRememberGithubToken(false);
            setRememberVercelToken(false);
            setShareError(null);
            setGithubError(null);
            setGithubNotice(null);
            setVercelError(null);
            setVercelNotice(null);
            setDomainError(null);
        }
    };

    const handleToggleShare = (checked: boolean) => {
        setShareError(null);
        toggleShareMutation.mutate({ projectId, isPublic: checked });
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

    const handleCopyRecord = async (value: string) => {
        try {
            await navigator.clipboard.writeText(value);
            setCopiedRecordValue(value);
            setTimeout(() => setCopiedRecordValue(null), 2000);
        } catch {
            setDomainError("Could not copy DNS value to clipboard.");
        }
    };

    const handleGithubConnectSubmit = (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (!fragmentId) return;
        setGithubError(null);
        setGithubNotice(null);
        pushGithubMutation.mutate({
            projectId,
            fragmentId,
            repoName: repoName.trim(),
            isPrivate,
            token: githubToken,
            rememberToken: rememberGithubToken,
        });
    };

    const handleGithubPushCommit = () => {
        if (!fragmentId) return;
        setGithubError(null);
        setGithubNotice(null);
        pushGithubMutation.mutate({
            projectId,
            fragmentId,
            commitMessage: commitMessage.trim() || undefined,
            token: githubToken.trim() || undefined,
            rememberToken: rememberGithubToken,
        });
    };

    const handleGithubPull = () => {
        setGithubError(null);
        setGithubNotice(null);
        pullGithubMutation.mutate({
            projectId,
            token: githubToken.trim() || undefined,
        });
    };

    const handleVercelConnectSubmit = (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (!fragmentId) return;
        setVercelError(null);
        setVercelNotice(null);
        deployVercelMutation.mutate({
            projectId,
            fragmentId,
            projectName: vercelProjectName.trim().toLowerCase(),
            token: vercelToken,
            syncSecrets,
            rememberToken: rememberVercelToken,
        });
    };

    const handleVercelRedeploy = () => {
        if (!fragmentId) return;
        setVercelError(null);
        setVercelNotice(null);
        deployVercelMutation.mutate({
            projectId,
            fragmentId,
            token: vercelToken.trim() || undefined,
            syncSecrets,
            rememberToken: rememberVercelToken,
        });
    };

    const handleAddCustomDomain = (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        setDomainError(null);
        const normalized = domainInput.trim().toLowerCase();
        if (!CUSTOM_DOMAIN_REGEX.test(normalized)) {
            setDomainError(
                "Enter a valid domain name such as app.example.com without protocol or path.",
            );
            return;
        }
        if (!vercelStatus?.hasSavedToken && !vercelToken.trim()) {
            setDomainError("Enter your Vercel access token above to configure a custom domain.");
            return;
        }
        customDomainMutation.mutate({
            projectId,
            domain: normalized,
            token: vercelToken.trim() || undefined,
        });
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

            <DialogContent className="max-h-[85vh] overflow-y-auto rounded-2xl border-border bg-card p-5 sm:max-w-md sm:p-6">
                <DialogHeader>
                    <DialogTitle className="text-base font-semibold tracking-tight text-foreground">
                        Publish project
                    </DialogTitle>
                    <DialogDescription className="text-xs text-muted-foreground">
                        Share a read-only link, sync code two-way with GitHub, or deploy to Vercel.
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
                            <div className="flex min-w-0 flex-col gap-1">
                                <Label
                                    htmlFor="share-public-toggle"
                                    className="flex items-center gap-1.5 text-sm font-medium text-foreground"
                                >
                                    <GlobeIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                                    Public read-only link
                                </Label>
                                <p className="text-xs text-muted-foreground">
                                    Anyone with the link can inspect the preview and source code. Your chat stays private.
                                </p>
                            </div>
                            <Switch
                                id="share-public-toggle"
                                checked={isPublic}
                                disabled={toggleShareMutation.isPending}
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
                                        className="h-9 min-w-0 flex-1 rounded-xl bg-muted/50 font-mono text-xs"
                                    />
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        onClick={handleCopyShareUrl}
                                        className="h-9 shrink-0 rounded-full px-3 text-xs"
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
                    <TabsContent value="github" className="m-0 flex flex-col gap-3.5">
                        {syncQuery.isLoading ? (
                            <div className="flex flex-col gap-2.5" role="status" aria-label="Loading GitHub sync status">
                                <div className="h-20 w-full animate-pulse rounded-xl bg-muted" />
                                <div className="h-9 w-full animate-pulse rounded-xl bg-muted" />
                            </div>
                        ) : syncQuery.isError ? (
                            <div
                                role="alert"
                                className="flex items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive-soft px-3 py-2.5 text-xs text-destructive"
                            >
                                <span className="min-w-0 flex-1">{syncQuery.error.message}</span>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => void syncQuery.refetch()}
                                    className="h-7 shrink-0 rounded-full px-2.5 text-xs"
                                >
                                    Retry
                                </Button>
                            </div>
                        ) : githubStatus?.connected ? (
                            <div className="flex flex-col gap-3.5">
                                {/* Connected Repository Status Card */}
                                <div className="flex flex-col gap-2 rounded-xl border border-border bg-muted/40 p-3.5">
                                    <div className="flex items-start justify-between gap-2">
                                        <div className="min-w-0 flex-1">
                                            <a
                                                href={`https://github.com/${githubStatus.repoFullName}`}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="inline-flex max-w-full items-center gap-1.5 text-sm font-semibold text-foreground underline-offset-4 hover:underline"
                                            >
                                                <span className="truncate">
                                                    {githubStatus.repoFullName}
                                                </span>
                                                <ExternalLinkIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                                            </a>
                                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                                <span className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 font-mono text-[11px] text-foreground">
                                                    <GitBranchIcon className="size-3 text-muted-foreground" aria-hidden />
                                                    {githubStatus.branch || "main"}
                                                </span>
                                                {githubStatus.lastCommitSha && (
                                                    <span className="rounded-full border border-border bg-card px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                                                        {githubStatus.lastCommitSha.slice(0, 7)}
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="ghost"
                                            disabled={githubBusy}
                                            onClick={() => disconnectGithubMutation.mutate({ projectId })}
                                            className="h-7 shrink-0 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
                                        >
                                            {disconnectGithubMutation.isPending ? (
                                                <Loader2Icon className="size-3 animate-spin" aria-hidden />
                                            ) : (
                                                <UnlinkIcon className="size-3" aria-hidden />
                                            )}
                                            Disconnect
                                        </Button>
                                    </div>

                                    <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                                        <LockIcon className="size-3 shrink-0" aria-hidden />
                                        {githubStatus.hasSavedToken
                                            ? "Encrypted token saved on server for push & pull."
                                            : "No token saved — enter a PAT below for this sync action."}
                                    </p>
                                </div>

                                {!fragmentId && (
                                    <p className="rounded-xl border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                                        Build a version before pushing commits. You can still pull from GitHub anytime.
                                    </p>
                                )}

                                <div className="flex flex-col gap-1.5">
                                    <Label htmlFor="github-commit-message" className="text-xs font-medium">
                                        Commit message <span className="font-normal text-muted-foreground">(optional)</span>
                                    </Label>
                                    <Input
                                        id="github-commit-message"
                                        value={commitMessage}
                                        onChange={(e) => setCommitMessage(e.target.value)}
                                        placeholder="Sync from Nova"
                                        maxLength={200}
                                        disabled={githubBusy || !fragmentId}
                                        className="h-9 rounded-xl text-sm"
                                    />
                                </div>

                                {!githubStatus.hasSavedToken && (
                                    <div className="flex flex-col gap-2">
                                        <div className="flex flex-col gap-1.5">
                                            <Label htmlFor="github-pat-connected" className="text-xs font-medium">
                                                Personal access token
                                            </Label>
                                            <Input
                                                id="github-pat-connected"
                                                type="password"
                                                autoComplete="off"
                                                value={githubToken}
                                                onChange={(e) => setGithubToken(e.target.value)}
                                                placeholder="ghp_... or github_pat_..."
                                                disabled={githubBusy}
                                                className="h-9 rounded-xl font-mono text-xs"
                                            />
                                        </div>
                                        <div className="flex items-start gap-2">
                                            <Checkbox
                                                id="github-remember-connected"
                                                checked={rememberGithubToken}
                                                onCheckedChange={(checked) =>
                                                    setRememberGithubToken(checked === true)
                                                }
                                                disabled={githubBusy || !canRememberTokens}
                                                className="mt-0.5"
                                            />
                                            <Label
                                                htmlFor="github-remember-connected"
                                                className="text-xs leading-snug font-normal text-foreground"
                                            >
                                                Save encrypted token for 2-way sync
                                            </Label>
                                        </div>
                                    </div>
                                )}

                                {githubError && (
                                    <p role="alert" className="flex items-start gap-1.5 text-xs text-destructive">
                                        <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                                        <span className="min-w-0 break-words">{githubError}</span>
                                    </p>
                                )}

                                {githubNotice && (
                                    <div className="rounded-xl border border-border bg-success-soft px-3 py-2 text-xs font-medium text-success-strong">
                                        {githubNotice}
                                    </div>
                                )}

                                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                    <Button
                                        type="button"
                                        onClick={handleGithubPushCommit}
                                        disabled={
                                            githubBusy ||
                                            !fragmentId ||
                                            (!githubStatus.hasSavedToken && !githubToken.trim())
                                        }
                                        className="h-9 rounded-full text-xs font-medium"
                                    >
                                        {pushGithubMutation.isPending ? (
                                            <>
                                                <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                                                Pushing…
                                            </>
                                        ) : (
                                            "Push commit"
                                        )}
                                    </Button>

                                    <Button
                                        type="button"
                                        variant="outline"
                                        onClick={handleGithubPull}
                                        disabled={
                                            githubBusy ||
                                            (!githubStatus.hasSavedToken && !githubToken.trim())
                                        }
                                        className="h-9 rounded-full text-xs font-medium"
                                    >
                                        {pullGithubMutation.isPending ? (
                                            <>
                                                <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                                                Pulling…
                                            </>
                                        ) : (
                                            <>
                                                <RefreshCcwIcon className="size-3.5" aria-hidden />
                                                Pull from GitHub
                                            </>
                                        )}
                                    </Button>
                                </div>
                            </div>
                        ) : (
                            <form onSubmit={handleGithubConnectSubmit} className="flex flex-col gap-3.5">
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
                                        disabled={githubBusy || !fragmentId}
                                        className="h-9 rounded-xl text-sm"
                                    />
                                </div>

                                <div className="flex items-center gap-2">
                                    <Checkbox
                                        id="github-private-repo"
                                        checked={isPrivate}
                                        onCheckedChange={(checked) => setIsPrivate(checked === true)}
                                        disabled={githubBusy || !fragmentId}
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
                                        disabled={githubBusy || !fragmentId}
                                        className="h-9 rounded-xl font-mono text-xs"
                                    />
                                </div>

                                <div className="flex flex-col gap-1 rounded-xl border border-border bg-muted/30 p-3">
                                    <div className="flex items-start gap-2">
                                        <Checkbox
                                            id="github-remember-token"
                                            checked={rememberGithubToken}
                                            onCheckedChange={(checked) =>
                                                setRememberGithubToken(checked === true)
                                            }
                                            disabled={githubBusy || !fragmentId || !canRememberTokens}
                                            className="mt-0.5"
                                        />
                                        <Label
                                            htmlFor="github-remember-token"
                                            className="text-xs leading-snug font-medium text-foreground"
                                        >
                                            Save encrypted token for 2-way sync
                                        </Label>
                                    </div>
                                    <p className="flex items-start gap-1 pl-6 text-[11px] text-muted-foreground">
                                        <LockIcon className="mt-0.5 size-3 shrink-0" aria-hidden />
                                        <span>
                                            {canRememberTokens
                                                ? "Encrypted with AES-256-GCM on the server and cleared if you disconnect."
                                                : "Server token encryption is not configured; token will be used once."}
                                        </span>
                                    </p>
                                </div>

                                {githubError && (
                                    <p role="alert" className="flex items-start gap-1.5 text-xs text-destructive">
                                        <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                                        <span className="min-w-0 break-words">{githubError}</span>
                                    </p>
                                )}

                                <Button
                                    type="submit"
                                    disabled={
                                        githubBusy ||
                                        !fragmentId ||
                                        !repoName.trim() ||
                                        !githubToken.trim()
                                    }
                                    className="mt-1 h-9 w-full rounded-full text-xs font-medium"
                                >
                                    {pushGithubMutation.isPending ? (
                                        <>
                                            <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                                            Creating & pushing…
                                        </>
                                    ) : (
                                        "Create & Push"
                                    )}
                                </Button>
                            </form>
                        )}
                    </TabsContent>

                    {/* Vercel Tab */}
                    <TabsContent value="vercel" className="m-0 flex flex-col gap-3.5">
                        {syncQuery.isLoading ? (
                            <div className="flex flex-col gap-2.5" role="status" aria-label="Loading Vercel deployment status">
                                <div className="h-20 w-full animate-pulse rounded-xl bg-muted" />
                                <div className="h-9 w-full animate-pulse rounded-xl bg-muted" />
                            </div>
                        ) : syncQuery.isError ? (
                            <div
                                role="alert"
                                className="flex items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive-soft px-3 py-2.5 text-xs text-destructive"
                            >
                                <span className="min-w-0 flex-1">{syncQuery.error.message}</span>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => void syncQuery.refetch()}
                                    className="h-7 shrink-0 rounded-full px-2.5 text-xs"
                                >
                                    Retry
                                </Button>
                            </div>
                        ) : vercelStatus?.connected ? (
                            <div className="flex flex-col gap-3.5">
                                {/* Connected Vercel Project Card */}
                                <div className="flex flex-col gap-2 rounded-xl border border-border bg-muted/40 p-3.5">
                                    <div className="flex items-start justify-between gap-2">
                                        <div className="min-w-0 flex-1">
                                            <p className="truncate text-sm font-semibold text-foreground">
                                                {vercelStatus.projectName}
                                            </p>
                                            {vercelStatus.productionUrl && (
                                                <a
                                                    href={vercelStatus.productionUrl}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    className="mt-1 inline-flex max-w-full items-center gap-1 text-xs font-medium text-foreground underline underline-offset-4 hover:text-muted-foreground"
                                                >
                                                    <span className="truncate">
                                                        {vercelStatus.productionUrl.replace(/^https?:\/\//, "")}
                                                    </span>
                                                    <ExternalLinkIcon className="size-3 shrink-0" aria-hidden />
                                                </a>
                                            )}
                                            {vercelStatus.customDomain && (
                                                <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                                                    Custom domain: {vercelStatus.customDomain}
                                                </p>
                                            )}
                                        </div>
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="ghost"
                                            disabled={vercelBusy}
                                            onClick={() => disconnectVercelMutation.mutate({ projectId })}
                                            className="h-7 shrink-0 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
                                        >
                                            {disconnectVercelMutation.isPending ? (
                                                <Loader2Icon className="size-3 animate-spin" aria-hidden />
                                            ) : (
                                                <UnlinkIcon className="size-3" aria-hidden />
                                            )}
                                            Disconnect
                                        </Button>
                                    </div>

                                    <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                                        <LockIcon className="size-3 shrink-0" aria-hidden />
                                        {vercelStatus.hasSavedToken
                                            ? "Encrypted token saved on server for re-deploys & domains."
                                            : "No token saved — enter a Vercel token below per action."}
                                    </p>
                                </div>

                                {!fragmentId && (
                                    <p className="rounded-xl border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                                        Build a version of your app before re-deploying to Vercel.
                                    </p>
                                )}

                                <div className="flex items-start gap-2">
                                    <Checkbox
                                        id="vercel-sync-secrets-connected"
                                        checked={syncSecrets}
                                        onCheckedChange={(checked) => setSyncSecrets(checked === true)}
                                        disabled={vercelBusy}
                                        className="mt-0.5"
                                    />
                                    <div className="flex flex-col gap-0.5">
                                        <Label
                                            htmlFor="vercel-sync-secrets-connected"
                                            className="text-xs font-medium text-foreground"
                                        >
                                            Sync project secrets
                                        </Label>
                                        <p className="text-[11px] text-muted-foreground">
                                            Upserts saved Project Secrets to Vercel Production & Preview environments.
                                        </p>
                                    </div>
                                </div>

                                {!vercelStatus.hasSavedToken && (
                                    <div className="flex flex-col gap-2">
                                        <div className="flex flex-col gap-1.5">
                                            <Label htmlFor="vercel-token-connected" className="text-xs font-medium">
                                                Vercel access token
                                            </Label>
                                            <Input
                                                id="vercel-token-connected"
                                                type="password"
                                                autoComplete="off"
                                                value={vercelToken}
                                                onChange={(e) => setVercelToken(e.target.value)}
                                                placeholder="Enter Vercel token"
                                                disabled={vercelBusy}
                                                className="h-9 rounded-xl font-mono text-xs"
                                            />
                                        </div>
                                        <div className="flex items-start gap-2">
                                            <Checkbox
                                                id="vercel-remember-connected"
                                                checked={rememberVercelToken}
                                                onCheckedChange={(checked) =>
                                                    setRememberVercelToken(checked === true)
                                                }
                                                disabled={vercelBusy || !canRememberTokens}
                                                className="mt-0.5"
                                            />
                                            <Label
                                                htmlFor="vercel-remember-connected"
                                                className="text-xs leading-snug font-normal text-foreground"
                                            >
                                                Save encrypted token for re-deploys & domains
                                            </Label>
                                        </div>
                                    </div>
                                )}

                                {vercelError && (
                                    <p role="alert" className="flex items-start gap-1.5 text-xs text-destructive">
                                        <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                                        <span className="min-w-0 break-words">{vercelError}</span>
                                    </p>
                                )}

                                {vercelNotice && (
                                    <div className="rounded-xl border border-border bg-success-soft px-3 py-2 text-xs font-medium text-success-strong">
                                        {vercelNotice}
                                    </div>
                                )}

                                <Button
                                    type="button"
                                    onClick={handleVercelRedeploy}
                                    disabled={
                                        vercelBusy ||
                                        !fragmentId ||
                                        (!vercelStatus.hasSavedToken && !vercelToken.trim())
                                    }
                                    className="h-9 w-full rounded-full text-xs font-medium"
                                >
                                    {deployVercelMutation.isPending ? (
                                        <>
                                            <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                                            Re-deploying…
                                        </>
                                    ) : (
                                        "Re-deploy latest"
                                    )}
                                </Button>

                                {/* Custom Domain Section */}
                                <div className="flex flex-col gap-2.5 border-t border-border pt-3.5">
                                    <div>
                                        <h3 className="text-xs font-semibold text-foreground">
                                            Custom domain
                                        </h3>
                                        <p className="text-[11px] text-muted-foreground">
                                            Attach a hostname you own and point its DNS record to Vercel.
                                        </p>
                                    </div>

                                    <form
                                        onSubmit={handleAddCustomDomain}
                                        className="flex flex-col gap-2 sm:flex-row sm:items-center"
                                    >
                                        <Input
                                            id="vercel-custom-domain"
                                            aria-label="Custom domain"
                                            value={domainInput}
                                            onChange={(e) => setDomainInput(e.target.value)}
                                            placeholder="app.yourdomain.com"
                                            disabled={vercelBusy}
                                            className="h-9 min-w-0 flex-1 rounded-xl font-mono text-xs"
                                        />
                                        <Button
                                            type="submit"
                                            variant="outline"
                                            disabled={
                                                vercelBusy ||
                                                !domainInput.trim() ||
                                                (!vercelStatus.hasSavedToken && !vercelToken.trim())
                                            }
                                            className="h-9 shrink-0 rounded-full px-4 text-xs font-medium"
                                        >
                                            {customDomainMutation.isPending ? (
                                                <>
                                                    <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                                                    Adding…
                                                </>
                                            ) : (
                                                "Add domain"
                                            )}
                                        </Button>
                                    </form>

                                    {domainError && (
                                        <p role="alert" className="text-xs text-destructive">
                                            {domainError}
                                        </p>
                                    )}

                                    {domainResult ? (
                                        <div className="flex flex-col gap-2 rounded-xl border border-border bg-muted/30 p-3">
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="min-w-0 truncate font-mono text-xs font-semibold text-foreground">
                                                    {domainResult.domain}
                                                </span>
                                                <span
                                                    className={
                                                        domainResult.verified
                                                            ? "shrink-0 rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-medium text-success-strong"
                                                            : "shrink-0 rounded-full border border-border bg-card px-2 py-0.5 text-[11px] font-medium text-muted-foreground"
                                                    }
                                                >
                                                    {domainResult.verified ? "Verified" : "Pending DNS"}
                                                </span>
                                            </div>

                                            {domainResult.dnsRecords.length > 0 && (
                                                <div className="overflow-x-auto rounded-lg border border-border bg-card">
                                                    <table className="w-full border-collapse text-left font-mono text-[11px]">
                                                        <thead>
                                                            <tr className="border-b border-border bg-muted/40 text-muted-foreground">
                                                                <th className="px-2.5 py-1.5 font-medium">Type</th>
                                                                <th className="px-2.5 py-1.5 font-medium">Name</th>
                                                                <th className="px-2.5 py-1.5 font-medium">Value</th>
                                                                <th className="w-8 px-1.5 py-1.5">
                                                                    <span className="sr-only">Copy</span>
                                                                </th>
                                                            </tr>
                                                        </thead>
                                                        <tbody className="divide-y divide-border">
                                                            {domainResult.dnsRecords.map((record, idx) => (
                                                                <tr key={`${record.type}-${record.name}-${idx}`}>
                                                                    <td className="px-2.5 py-1.5 font-semibold text-foreground">
                                                                        {record.type}
                                                                    </td>
                                                                    <td className="max-w-[96px] truncate px-2.5 py-1.5 text-muted-foreground">
                                                                        {record.name}
                                                                    </td>
                                                                    <td className="break-all px-2.5 py-1.5 text-foreground">
                                                                        {record.value}
                                                                    </td>
                                                                    <td className="px-1.5 py-1.5 text-right">
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => void handleCopyRecord(record.value)}
                                                                            aria-label={`Copy ${record.type} record value`}
                                                                            className="inline-flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                                                                        >
                                                                            {copiedRecordValue === record.value ? (
                                                                                <CheckIcon className="size-3 text-success-strong" aria-hidden />
                                                                            ) : (
                                                                                <CopyIcon className="size-3" aria-hidden />
                                                                            )}
                                                                        </button>
                                                                    </td>
                                                                </tr>
                                                            ))}
                                                        </tbody>
                                                    </table>
                                                </div>
                                            )}
                                        </div>
                                    ) : (
                                        vercelStatus.customDomain && (
                                            <p className="text-[11px] text-muted-foreground">
                                                Active domain:{" "}
                                                <span className="font-mono text-foreground">
                                                    {vercelStatus.customDomain}
                                                </span>{" "}
                                                — click Add domain to verify DNS status.
                                            </p>
                                        )
                                    )}
                                </div>
                            </div>
                        ) : (
                            <form onSubmit={handleVercelConnectSubmit} className="flex flex-col gap-3.5">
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
                                        disabled={vercelBusy || !fragmentId}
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
                                        disabled={vercelBusy || !fragmentId}
                                        className="h-9 rounded-xl font-mono text-xs"
                                    />
                                </div>

                                <div className="flex flex-col gap-2 rounded-xl border border-border bg-muted/30 p-3">
                                    <div className="flex items-start gap-2">
                                        <Checkbox
                                            id="vercel-remember-token"
                                            checked={rememberVercelToken}
                                            onCheckedChange={(checked) =>
                                                setRememberVercelToken(checked === true)
                                            }
                                            disabled={vercelBusy || !fragmentId || !canRememberTokens}
                                            className="mt-0.5"
                                        />
                                        <Label
                                            htmlFor="vercel-remember-token"
                                            className="text-xs leading-snug font-medium text-foreground"
                                        >
                                            Save encrypted token for re-deploys & domains
                                        </Label>
                                    </div>
                                    <p className="flex items-start gap-1 pl-6 text-[11px] text-muted-foreground">
                                        <LockIcon className="mt-0.5 size-3 shrink-0" aria-hidden />
                                        <span>
                                            {canRememberTokens
                                                ? "Encrypted with AES-256-GCM on the server and cleared if you disconnect."
                                                : "Server token encryption is not configured; token will be used once."}
                                        </span>
                                    </p>
                                </div>

                                <div className="flex items-start gap-2">
                                    <Checkbox
                                        id="vercel-sync-secrets"
                                        checked={syncSecrets}
                                        onCheckedChange={(checked) => setSyncSecrets(checked === true)}
                                        disabled={vercelBusy || !fragmentId}
                                        className="mt-0.5"
                                    />
                                    <div className="flex flex-col gap-0.5">
                                        <Label
                                            htmlFor="vercel-sync-secrets"
                                            className="text-xs font-medium text-foreground"
                                        >
                                            Sync project secrets
                                        </Label>
                                        <p className="text-[11px] text-muted-foreground">
                                            Upserts saved Project Secrets to Vercel Production & Preview environments.
                                        </p>
                                    </div>
                                </div>

                                {vercelError && (
                                    <p role="alert" className="flex items-start gap-1.5 text-xs text-destructive">
                                        <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                                        <span className="min-w-0 break-words">{vercelError}</span>
                                    </p>
                                )}

                                <Button
                                    type="submit"
                                    disabled={
                                        vercelBusy ||
                                        !fragmentId ||
                                        !vercelProjectName.trim() ||
                                        !vercelToken.trim()
                                    }
                                    className="mt-1 h-9 w-full rounded-full text-xs font-medium"
                                >
                                    {deployVercelMutation.isPending ? (
                                        <>
                                            <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                                            Deploying to Vercel…
                                        </>
                                    ) : (
                                        "Deploy to Vercel"
                                    )}
                                </Button>
                            </form>
                        )}
                    </TabsContent>
                </Tabs>
            </DialogContent>
        </Dialog>
    );
}
