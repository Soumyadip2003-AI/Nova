"use client";

import { useIsMobile } from "@/hooks/use-mobile";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { MessagesContainer } from "../components/messages-container";
import { Suspense, useCallback, useMemo, useState } from "react";
import { useTRPC } from "@/trpc/client";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Fragment } from "@/generated/prisma";
import { ProjectHeader } from "../components/project-header";
import { FragmentWeb } from "../components/fragment-web";
import { PublishDialog } from "../components/publish-dialog";
import type { PickedElement } from "../components/element-picker";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EyeIcon, CodeIcon } from "lucide-react";
import { FileExplorer, type VersionSnapshot } from "@/components/file-explorer";
import { UserControl } from "@/components/user-control";

interface Props {
    projectId: string;
}

// Loading skeleton for messages
const MessagesLoadingSkeleton = () => (
    <div className="flex h-full flex-col gap-4 p-5" role="status">
        <span className="sr-only">Loading the chat</span>
        <div className="ml-auto h-12 w-3/4 animate-pulse rounded-xl bg-muted" />
        <div className="h-36 w-full animate-pulse rounded-xl bg-muted" />
        <div className="h-4 w-2/3 animate-pulse rounded-xl bg-muted" />
    </div>
);

// Loading skeleton for header
const HeaderLoadingSkeleton = () => (
    <div className="flex items-center gap-3" role="status">
        <span className="sr-only">Loading the project</span>
        <div className="size-7 animate-pulse rounded-xl bg-muted" />
        <div className="h-5 w-40 animate-pulse rounded-xl bg-muted" />
    </div>
);

const EmptyState = ({
    icon: Icon,
    title,
    body,
}: {
    icon: typeof EyeIcon;
    title: string;
    body: string;
}) => (
    <div className="flex h-full flex-col items-center justify-center p-8 text-center">
        <span className="mb-5 flex size-12 items-center justify-center rounded-full bg-accent text-accent-foreground">
            <Icon className="size-5" aria-hidden />
        </span>
        <h2 className="text-xl font-bold text-balance">{title}</h2>
        <p className="mt-2 max-w-xs text-sm text-muted-foreground text-pretty">{body}</p>
    </div>
);

const tabTriggerClass =
    "h-8 flex-none gap-2 rounded-full border-0 px-4 text-sm font-medium text-muted-foreground shadow-none focus-visible:ring-2 focus-visible:ring-ring data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-[0_1px_3px_rgba(11,27,51,.14)] dark:text-muted-foreground dark:data-[state=active]:bg-card dark:data-[state=active]:text-foreground";

export const ProjectView = ({ projectId }: Props) => {
    const [activeFragment, setActiveFragment] = useState<Fragment | null>(null);
    const [tabState, setTabState] = useState<"preview" | "code">("preview");
    const [pickedElement, setPickedElement] = useState<PickedElement | null>(null);
    const trpc = useTRPC();
    const queryClient = useQueryClient();
    // Side by side only from 1024px: below that the chat column was about 260px,
    // too narrow for the composer, so its pickers ran under the Send button.
    const isMobile = useIsMobile(1024);

    // Ensure project exists and is hydrated from server prefetch
    const { data: project } = useSuspenseQuery({
        ...trpc.projects.getOne.queryOptions({
            id: projectId,
        }),
        staleTime: 5 * 60 * 1000,
    });
    const role = project.role;
    const isOwner = role === "OWNER";
    const isViewer = role === "VIEWER";

    const updateFileMutation = useMutation(
        trpc.sandbox.updateFile.mutationOptions({
            onSuccess: (res) => {
                setActiveFragment((prev) => (prev ? { ...prev, files: res.files } : prev));
                queryClient.invalidateQueries({
                    queryKey: trpc.messages.getMany.queryKey({ projectId }),
                });
            },
        }),
    );

    const pushGithubMutation = useMutation(trpc.publish.pushToGithub.mutationOptions());
    const deployVercelMutation = useMutation(trpc.publish.deployToVercel.mutationOptions());
    const toggleShareMutation = useMutation(
        trpc.publish.toggleShare.mutationOptions({
            onSuccess: () => {
                queryClient.invalidateQueries(trpc.projects.getOne.queryOptions({ id: projectId }));
            },
        }),
    );

    const handleSaveFile = useCallback(
        async (path: string, content: string) => {
            if (!activeFragment) return { synced: false };
            const res = await updateFileMutation.mutateAsync({
                fragmentId: activeFragment.id,
                path,
                content,
            });
            return { synced: res.synced };
        },
        [activeFragment, updateFileMutation],
    );

    const handleFetchLogs = useCallback(async () => {
        if (!activeFragment) return { alive: false, logs: "" };
        return queryClient.fetchQuery({
            ...trpc.sandbox.getLogs.queryOptions({ fragmentId: activeFragment.id }),
            staleTime: 0,
        });
    }, [activeFragment, queryClient, trpc.sandbox.getLogs]);

    // Reuse cached messages to supply saved version snapshots to the diff viewer.
    const { data: messages } = useQuery({
        ...trpc.messages.getMany.queryOptions({ projectId }),
        staleTime: 30_000,
    });

    const versions = useMemo<VersionSnapshot[]>(() => {
        if (!messages) return [];
        const out: VersionSnapshot[] = [];
        for (const msg of messages) {
            if (msg.fragment?.files && typeof msg.fragment.files === "object") {
                out.push({
                    id: msg.fragment.id,
                    label: `v${out.length + 1}`,
                    files: msg.fragment.files as Record<string, string>,
                });
            }
        }
        return out;
    }, [messages]);

    return (
        <div className="flex h-dvh flex-col bg-muted text-foreground">
            {/* Workspace header */}
            <header className="flex h-[58px] shrink-0 items-center justify-between gap-3 border-b border-border bg-card px-3 sm:px-5">
                <Suspense fallback={<HeaderLoadingSkeleton />}>
                    <ProjectHeader projectId={projectId} />
                </Suspense>

                <div className="flex shrink-0 items-center gap-2">
                    {isOwner && (
                        <PublishDialog
                            projectId={project.id}
                            projectName={project.name}
                            fragmentId={activeFragment?.id ?? null}
                            initialIsPublic={project.isPublic}
                            initialShareSlug={project.shareSlug}
                            onPushGithub={(input) => pushGithubMutation.mutateAsync(input)}
                            onDeployVercel={(input) => deployVercelMutation.mutateAsync(input)}
                            onToggleShare={(input) => toggleShareMutation.mutateAsync(input)}
                        />
                    )}
                    <UserControl />
                </div>
            </header>

            <main className="flex min-h-0 flex-1">
            {/* Phones stack chat above preview; wider screens sit them side by side */}
            <ResizablePanelGroup
                key={isMobile ? "vertical" : "horizontal"}
                direction={isMobile ? "vertical" : "horizontal"}
                className="min-h-0 flex-1"
            >
                {/* Left panel: chat */}
                <ResizablePanel
                    defaultSize={isMobile ? 55 : 35}
                    minSize={isMobile ? 25 : 30}
                    maxSize={isMobile ? 75 : 50}
                    className="flex min-h-0 flex-col bg-card"
                >
                    <section aria-label="Chat" className="flex h-full min-h-0 flex-col">
                        <Suspense fallback={<MessagesLoadingSkeleton />}>
                            <MessagesContainer
                                projectId={projectId}
                                activeFragment={activeFragment}
                                setActiveFragment={setActiveFragment}
                                pickedElement={pickedElement}
                                onClearPickedElement={() => setPickedElement(null)}
                                readOnly={isViewer}
                            />
                        </Suspense>
                    </section>
                </ResizablePanel>

                <ResizableHandle
                    withHandle
                    className="w-px bg-border focus-visible:ring-2 focus-visible:ring-ring data-[panel-group-direction=vertical]:h-px data-[panel-group-direction=vertical]:w-full"
                />

                {/* Right panel: preview and code */}
                <ResizablePanel
                    defaultSize={isMobile ? 45 : 65}
                    minSize={isMobile ? 25 : 50}
                >
                    <Tabs
                        className="flex h-full min-h-0 flex-col gap-3 p-3 sm:px-5 sm:pt-4 sm:pb-5"
                        defaultValue="preview"
                        value={tabState}
                        onValueChange={(value) => setTabState(value as "preview" | "code")}
                    >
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

                        <TabsContent
                            value="preview"
                            className="m-0 min-h-0 flex-1 overflow-hidden rounded-2xl bg-card shadow-float data-[state=inactive]:hidden"
                        >
                            {activeFragment ? (
                                <FragmentWeb
                                    key={activeFragment.id}
                                    data={activeFragment}
                                    onFetchLogs={isViewer ? undefined : handleFetchLogs}
                                    hasDbSnapshot={!!activeFragment.dbSnapshotPath}
                                    onPickElement={isViewer ? undefined : setPickedElement}
                                />
                            ) : (
                                <EmptyState
                                    icon={EyeIcon}
                                    title="No preview yet"
                                    body="Tell Nova what to build in the chat. Your app shows up here when it is ready."
                                />
                            )}
                        </TabsContent>

                        <TabsContent
                            value="code"
                            className="m-0 min-h-0 flex-1 overflow-hidden rounded-2xl bg-card shadow-float data-[state=inactive]:hidden"
                        >
                            {activeFragment?.files ? (
                                <FileExplorer
                                    key={activeFragment.id}
                                    files={activeFragment.files as { [path: string]: string }}
                                    activeVersionId={activeFragment.id}
                                    versions={versions}
                                    fragmentId={activeFragment.id}
                                    onSaveFile={isViewer ? undefined : handleSaveFile}
                                />
                            ) : (
                                <EmptyState
                                    icon={CodeIcon}
                                    title="No code yet"
                                    body="The files Nova writes for your app show up here. You never have to edit them."
                                />
                            )}
                        </TabsContent>
                    </Tabs>
                </ResizablePanel>
            </ResizablePanelGroup>
            </main>
        </div>
    );
};
