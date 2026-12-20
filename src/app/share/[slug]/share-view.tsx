"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import {
    ClockIcon,
    CodeIcon,
    ExternalLinkIcon,
    EyeIcon,
    GlobeIcon,
    RefreshCcwIcon,
} from "lucide-react";
import { Logo } from "@/components/logo";
import { stripEnvFiles } from "@/lib/env-filter";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const FileExplorer = dynamic(
    () => import("@/components/file-explorer").then((mod) => mod.FileExplorer),
    {
        ssr: false,
        loading: () => (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                Loading code viewer…
            </div>
        ),
    },
);

export interface ShareFragmentData {
    id: string;
    title: string;
    sandboxUrl: string;
    files: Record<string, string>;
}

interface ShareViewProps {
    projectName: string;
    fragment: ShareFragmentData | null;
    previewAlive?: boolean;
}

const tabTriggerClass =
    "h-8 flex-none gap-2 rounded-full border-0 px-4 text-sm font-medium text-muted-foreground shadow-none focus-visible:ring-2 focus-visible:ring-ring data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-[0_1px_3px_rgba(11,27,51,.14)] dark:text-muted-foreground dark:data-[state=active]:bg-card dark:data-[state=active]:text-foreground";

const EmptyState = ({
    icon: Icon,
    title,
    body,
    action,
}: {
    icon: typeof EyeIcon;
    title: string;
    body: string;
    action?: ReactNode;
}) => (
    <div className="flex h-full flex-col items-center justify-center p-8 text-center">
        <span className="mb-5 flex size-12 items-center justify-center rounded-full bg-accent text-accent-foreground">
            <Icon className="size-5" aria-hidden />
        </span>
        <h2 className="text-xl font-bold text-balance">{title}</h2>
        <p className="mt-2 max-w-xs text-sm text-muted-foreground text-pretty">{body}</p>
        {action ? <div className="mt-5">{action}</div> : null}
    </div>
);

export function ShareView({ projectName, fragment, previewAlive = true }: ShareViewProps) {
    const [tabState, setTabState] = useState<"preview" | "code">("preview");
    const [iframeKey, setIframeKey] = useState(0);

    const visibleFiles = fragment ? stripEnvFiles(fragment.files) : {};
    const hasFiles = Object.keys(visibleFiles).length > 0;
    const hasPreview = Boolean(fragment?.sandboxUrl);

    return (
        <div className="flex h-dvh flex-col bg-muted text-foreground">
            {/* Minimal read-only header */}
            <header className="flex h-[58px] shrink-0 items-center justify-between gap-4 border-b border-border bg-card px-4 sm:px-6">
                <div className="flex min-w-0 items-center gap-3">
                    <Link
                        href="/"
                        className="shrink-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                        <Logo size={24} showText />
                    </Link>
                    <span className="h-4 w-px shrink-0 bg-border" aria-hidden />
                    <h1 className="truncate text-sm font-semibold tracking-tight text-foreground">
                        {projectName}
                    </h1>
                </div>

                <Link
                    href="/"
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                    Built with Nova
                </Link>
            </header>

            <main className="flex min-h-0 flex-1 flex-col">
                <Tabs
                    className="flex h-full min-h-0 flex-col gap-3 p-3 sm:px-6 sm:pt-4 sm:pb-6"
                    value={tabState}
                    onValueChange={(value) => setTabState(value as "preview" | "code")}
                >
                    <div className="flex items-center justify-between gap-3">
                        <TabsList
                            aria-label="View"
                            className="h-auto gap-1 rounded-full bg-[color-mix(in_srgb,var(--foreground)_7%,transparent)] p-1"
                        >
                            <TabsTrigger value="preview" className={tabTriggerClass}>
                                <EyeIcon className="size-4" aria-hidden />
                                Preview
                            </TabsTrigger>
                            <TabsTrigger value="code" className={tabTriggerClass}>
                                <CodeIcon className="size-4" aria-hidden />
                                Code
                            </TabsTrigger>
                        </TabsList>

                        <span className="hidden text-xs text-muted-foreground sm:inline">
                            Read-only snapshot
                        </span>
                    </div>

                    <TabsContent
                        value="preview"
                        className="m-0 min-h-0 flex-1 overflow-hidden rounded-2xl bg-card shadow-float data-[state=inactive]:hidden"
                    >
                        {hasPreview && previewAlive && fragment ? (
                            <div className="flex h-full w-full flex-col bg-card">
                                <div className="flex items-center gap-1.5 border-b border-border p-2">
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="ghost"
                                        onClick={() => setIframeKey((k) => k + 1)}
                                        aria-label="Reload preview"
                                        className="size-9 rounded-xl p-0 text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                                    >
                                        <RefreshCcwIcon className="size-4" aria-hidden />
                                    </Button>

                                    <div className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-xl bg-muted px-3">
                                        <GlobeIcon
                                            className="size-3.5 shrink-0 text-muted-foreground"
                                            aria-hidden
                                        />
                                        <span className="truncate font-mono text-xs text-muted-foreground">
                                            {fragment.sandboxUrl}
                                        </span>
                                    </div>

                                    <Button
                                        asChild
                                        size="sm"
                                        variant="ghost"
                                        className="size-9 rounded-xl p-0 text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                                    >
                                        <a
                                            href={fragment.sandboxUrl}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            aria-label="Open preview in new tab"
                                        >
                                            <ExternalLinkIcon className="size-4" aria-hidden />
                                        </a>
                                    </Button>
                                </div>

                                <div className="relative min-h-0 flex-1 bg-background">
                                    <iframe
                                        key={iframeKey}
                                        src={fragment.sandboxUrl}
                                        title={`${projectName} preview`}
                                        sandbox="allow-forms allow-scripts allow-same-origin"
                                        className="h-full w-full border-0"
                                    />
                                </div>
                            </div>
                        ) : hasPreview && !previewAlive ? (
                            <EmptyState
                                icon={ClockIcon}
                                title="Preview paused"
                                body="This live sandbox went to sleep after sitting idle. You can still browse every source file in the Code tab."
                                action={
                                    hasFiles ? (
                                        <Button
                                            type="button"
                                            onClick={() => setTabState("code")}
                                            className="h-9 gap-2 rounded-full px-5 text-sm font-medium"
                                        >
                                            <CodeIcon className="size-4" aria-hidden />
                                            Browse code
                                        </Button>
                                    ) : undefined
                                }
                            />
                        ) : (
                            <EmptyState
                                icon={EyeIcon}
                                title="No preview available"
                                body="This shared project does not have a live preview snapshot yet."
                                action={
                                    hasFiles ? (
                                        <Button
                                            type="button"
                                            onClick={() => setTabState("code")}
                                            className="h-9 gap-2 rounded-full px-5 text-sm font-medium"
                                        >
                                            <CodeIcon className="size-4" aria-hidden />
                                            Browse code
                                        </Button>
                                    ) : undefined
                                }
                            />
                        )}
                    </TabsContent>

                    <TabsContent
                        value="code"
                        className="m-0 min-h-0 flex-1 overflow-hidden rounded-2xl bg-card shadow-float data-[state=inactive]:hidden"
                    >
                        {tabState === "code" && hasFiles && fragment ? (
                            <FileExplorer key={fragment.id} files={visibleFiles} />
                        ) : !hasFiles || !fragment ? (
                            <EmptyState
                                icon={CodeIcon}
                                title="No code available"
                                body="This shared project does not have any source files yet."
                            />
                        ) : null}
                    </TabsContent>
                </Tabs>
            </main>
        </div>
    );
}
