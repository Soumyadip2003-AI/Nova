"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import TextareaAutosize from "react-textarea-autosize";
import { z } from "zod";
import { toast } from "sonner";
import { useState, useEffect, useCallback, useMemo } from "react";
import { ArrowUpIcon, BlocksIcon, BookOpenIcon, CheckIcon, Loader2Icon, ServerIcon, SettingsIcon, Square } from "lucide-react";
import { useMutation, useQueryClient, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { useTRPC } from "@/trpc/client";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Form, FormField } from "@/components/ui/form";
import { Usage } from "./usage";
import { useIsMobile } from "@/hooks/use-mobile";
import { useRouter } from "next/navigation";
import { EffortSelector, ModelSelector, useEffort } from "@/components/model-selector";
import { AttachButton, AttachmentTray, useAttachments } from "@/components/attachments";
import { PickedElementChip, formatPromptWithTarget, type PickedElement } from "./element-picker";
import { ProjectSettingsDialog, type ProjectSettingsTab } from "./project-settings-dialog";
import { BUILTIN_SKILLS, CUSTOM_SKILL_PREFIX, MAX_PROJECT_SKILLS } from "@/lib/skills-catalog";
import { MAX_PROJECT_MCP_SERVERS } from "@/lib/mcp-validation";

interface Props {
    projectId: string;
    isThinking?: boolean;
    onCancelThinking?: () => void;
    pickedElement?: PickedElement | null;
    onClearPickedElement?: () => void;
    readOnly?: boolean;
}

const formSchema = z.object({
    value: z.string()
        .min(1, { message: "Value is required" })
        .max(10000, { message: "Value is too long" }),
});

export const MessageForm = ({
    projectId,
    isThinking = false,
    onCancelThinking,
    pickedElement,
    onClearPickedElement,
    readOnly = false,
}: Props) => {
    const trpc = useTRPC();
    const router = useRouter();
    const queryClient = useQueryClient();
    const [isCancelling, setIsCancelling] = useState(false);
    const [isFocused, setIsFocused] = useState(false);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [settingsTab, setSettingsTab] = useState<ProjectSettingsTab>("team");
    const [slashIndex, setSlashIndex] = useState(0);
    const [dismissedSlashValue, setDismissedSlashValue] = useState<string | null>(null);
    const [effort, setEffort] = useEffort();
    const isMobile = useIsMobile();
    const references = useAttachments();

    // Fetch project data for model selection
    const { data: project } = useSuspenseQuery(
        trpc.projects.getOne.queryOptions({ id: projectId })
    );
    const isOwner = project.role === "OWNER";

    const openSettings = useCallback((tab: ProjectSettingsTab) => {
        setSettingsTab(tab);
        setSettingsOpen(true);
    }, []);

    const { data: projectExtensions } = useQuery({
        ...trpc.extensions.getProjectExtensions.queryOptions({ projectId }),
        enabled: isOwner,
    });
    const { data: library } = useQuery({
        ...trpc.extensions.listLibrary.queryOptions(),
        enabled: isOwner,
    });

    const setExtensionsMutation = useMutation(
        trpc.extensions.setProjectExtensions.mutationOptions({
            onSuccess: () => {
                queryClient.invalidateQueries({
                    queryKey: trpc.extensions.getProjectExtensions.queryKey({ projectId }),
                });
            },
            onError: (error) => toast.error(error.message),
        }),
    );

    const enabledSkills = useMemo(
        () => projectExtensions?.enabledSkills ?? [],
        [projectExtensions?.enabledSkills],
    );
    const enabledMcpIds = useMemo(
        () => projectExtensions?.enabledMcpIds ?? [],
        [projectExtensions?.enabledMcpIds],
    );
    const activeExtensionCount = enabledSkills.length + enabledMcpIds.length;

    // Credits change while a build runs (charged at the start, maybe refunded
    // at the end): poll only then. Always polling kept the database awake.
    const { data: usage } = useQuery({
        ...trpc.usage.status.queryOptions(),
        refetchInterval: isThinking ? 5000 : false,
    });
    // One last refresh when a build ends, to show a refund.
    useEffect(() => {
        if (!isThinking) queryClient.invalidateQueries(trpc.usage.status.queryOptions());
    }, [isThinking, queryClient, trpc]);
    const showUsage = !!usage;

    // Model update mutation
    const updateModel = useMutation(
        trpc.projects.updateModel.mutationOptions({
            onSuccess: () => {
                queryClient.invalidateQueries(
                    trpc.projects.getOne.queryOptions({ id: projectId })
                );
            },
            onError: (error) => toast.error(error.message),
        })
    );

    const form = useForm<z.infer<typeof formSchema>>({
        resolver: zodResolver(formSchema),
        defaultValues: {
            value: "",
        },
    });

    const createMessage = useMutation(trpc.messages.create.mutationOptions({
        onSuccess: () => {
            // Invalidate queries after successful message creation
            queryClient.invalidateQueries(
                trpc.messages.getMany.queryOptions({ projectId }),
            );
            queryClient.invalidateQueries(
                trpc.usage.status.queryOptions(),
            );
        },
        onError: (error) => {
            toast.error(error.message);

            if(error.data?.code=== "TOO_MANY_REQUESTS")
            {
                router.push("/pricing");
            }
        },
    }));

    const onSubmit = async (values: z.infer<typeof formSchema>) => {
        if (readOnly) return;
        if (references.uploading) {
            toast.info("Your files are still uploading. Send again in a moment.");
            return;
        }
        const value = formatPromptWithTarget(values.value, pickedElement ?? null);
        form.reset({ value: "" });
        onClearPickedElement?.();
        createMessage.mutate(
            {
                value,
                projectId,
                effort,
                attachments: references.attachments.length ? references.attachments : undefined,
            },
            { onSuccess: () => references.clear() },
        );
    };

    const handleStopThinking = useCallback(async () => {
        if (isCancelling || !onCancelThinking) return;

        setIsCancelling(true);
        try {
            const response = await fetch('/api/cancel-thinking', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ projectId })
            });

            if (response.ok) {
                onCancelThinking();
                toast.success("Task cancelled");
            } else {
                toast.error("Failed to cancel task");
            }
        } catch (error) {
            console.error('Error cancelling:', error);
            toast.error("Failed to cancel task");
        } finally {
            setIsCancelling(false);
        }
    }, [isCancelling, onCancelThinking, projectId]);

    const isButtonDisabled = readOnly || (!form.formState.isValid && !isThinking);
    const rawValue = form.watch("value") ?? "";

    const slashMatch = useMemo(() => {
        if (readOnly || isThinking) return null;
        if (dismissedSlashValue !== null && dismissedSlashValue === rawValue) return null;
        return rawValue.match(/(?:^|\s)\/([^\s]*)$/);
    }, [rawValue, readOnly, isThinking, dismissedSlashValue]);

    type SlashItem = {
        id: string;
        command: string;
        label: string;
        subtitle: string;
        kind: "action" | "skill" | "mcp";
        active?: boolean;
        keywords: string;
        run: () => void;
    };

    const stripSlashToken = useCallback(() => {
        const current = form.getValues("value");
        const next = current.replace(/(?:^|\s)\/[^\s]*$/, (match) => (match.startsWith(" ") ? " " : "")).trimEnd();
        form.setValue("value", next, { shouldDirty: true, shouldValidate: true });
        setDismissedSlashValue(null);
    }, [form]);

    const toggleProjectSkill = useCallback(
        (skillId: string, label: string) => {
            if (!isOwner) return;
            const exists = enabledSkills.includes(skillId);
            if (!exists && enabledSkills.length >= MAX_PROJECT_SKILLS) {
                toast.error(`Up to ${MAX_PROJECT_SKILLS} skills can be active on one project.`);
                return;
            }
            const nextSkills = exists
                ? enabledSkills.filter((id) => id !== skillId)
                : [...enabledSkills, skillId];
            setExtensionsMutation.mutate(
                { projectId, enabledSkills: nextSkills, enabledMcpIds },
                { onSuccess: () => toast.success(`${exists ? "Disabled" : "Enabled"} ${label}`) },
            );
        },
        [isOwner, enabledSkills, enabledMcpIds, projectId, setExtensionsMutation],
    );

    const toggleProjectMcp = useCallback(
        (mcpId: string, label: string) => {
            if (!isOwner) return;
            const exists = enabledMcpIds.includes(mcpId);
            if (!exists && enabledMcpIds.length >= MAX_PROJECT_MCP_SERVERS) {
                toast.error(`Up to ${MAX_PROJECT_MCP_SERVERS} MCP servers can be active on one project.`);
                return;
            }
            const nextMcpIds = exists
                ? enabledMcpIds.filter((id) => id !== mcpId)
                : [...enabledMcpIds, mcpId];
            setExtensionsMutation.mutate(
                { projectId, enabledSkills, enabledMcpIds: nextMcpIds },
                { onSuccess: () => toast.success(`${exists ? "Disabled" : "Enabled"} ${label}`) },
            );
        },
        [isOwner, enabledSkills, enabledMcpIds, projectId, setExtensionsMutation],
    );

    const slashItems = useMemo<SlashItem[]>(() => {
        if (!slashMatch) return [];
        const query = (slashMatch[1] ?? "").toLowerCase();
        const items: SlashItem[] = [];

        if (isOwner) {
            items.push(
                {
                    id: "action-skill",
                    command: "/skill",
                    label: "Add or manage skills",
                    subtitle: "Create custom SKILL.md or toggle built-ins",
                    kind: "action",
                    keywords: "skill skills add custom manage prompt",
                    run: () => {
                        stripSlashToken();
                        openSettings("extensions");
                    },
                },
                {
                    id: "action-mcp",
                    command: "/mcp",
                    label: "Add or manage MCP servers",
                    subtitle: "Connect Context7 or any HTTPS MCP server",
                    kind: "action",
                    keywords: "mcp server servers add connect context7 tools",
                    run: () => {
                        stripSlashToken();
                        openSettings("extensions");
                    },
                },
            );
        }

        items.push({
            id: "action-settings",
            command: "/settings",
            label: "Project settings",
            subtitle: isOwner ? "Team, backend, skills & secrets" : "Team members",
            kind: "action",
            keywords: "settings project team backend secrets",
            run: () => {
                stripSlashToken();
                openSettings("team");
            },
        });

        if (isOwner) {
            for (const skill of BUILTIN_SKILLS) {
                const active = enabledSkills.includes(skill.id);
                items.push({
                    id: skill.id,
                    command: `/${skill.id.replace("builtin:", "")}`,
                    label: skill.name,
                    subtitle: skill.tagline,
                    kind: "skill",
                    active,
                    keywords: `skill ${skill.name} ${skill.category} ${skill.tagline} ${skill.id}`.toLowerCase(),
                    run: () => {
                        stripSlashToken();
                        toggleProjectSkill(skill.id, skill.name);
                    },
                });
            }
            for (const custom of library?.customSkills ?? []) {
                const skillKey = `${CUSTOM_SKILL_PREFIX}${custom.id}`;
                const active = enabledSkills.includes(skillKey);
                items.push({
                    id: skillKey,
                    command: `/${custom.slug}`,
                    label: custom.name,
                    subtitle: custom.description || "Custom skill",
                    kind: "skill",
                    active,
                    keywords: `skill custom ${custom.name} ${custom.slug} ${custom.description}`.toLowerCase(),
                    run: () => {
                        stripSlashToken();
                        toggleProjectSkill(skillKey, custom.name);
                    },
                });
            }
            for (const server of library?.mcpServers ?? []) {
                const active = enabledMcpIds.includes(server.id);
                items.push({
                    id: `mcp-${server.id}`,
                    command: `/mcp:${server.name.toLowerCase().replace(/\s+/g, "-")}`,
                    label: server.name,
                    subtitle: server.toolCount > 0 ? `${server.toolCount} MCP tools` : server.url,
                    kind: "mcp",
                    active,
                    keywords: `mcp server ${server.name} ${server.url}`.toLowerCase(),
                    run: () => {
                        stripSlashToken();
                        toggleProjectMcp(server.id, server.name);
                    },
                });
            }
        }

        if (!query) return items.slice(0, 8);
        return items
            .filter((item) => item.command.toLowerCase().includes(query) || item.keywords.includes(query))
            .slice(0, 8);
    }, [slashMatch, isOwner, enabledSkills, enabledMcpIds, library, openSettings, stripSlashToken, toggleProjectSkill, toggleProjectMcp]);

    const slashOpen = Boolean(slashMatch && slashItems.length > 0);
    const safeSlashIndex = slashItems.length > 0 ? Math.min(slashIndex, slashItems.length - 1) : 0;
    const slashQueryKey = slashMatch?.[1] ?? null;

    useEffect(() => {
        setSlashIndex(0);
    }, [slashQueryKey]);

    // Global keyboard shortcut for cancel
    useEffect(() => {
        if (readOnly || !isThinking || isMobile) return;

        const handleGlobalKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                e.stopPropagation();
                handleStopThinking();
            }
        };

        document.addEventListener('keydown', handleGlobalKeyDown);
        return () => document.removeEventListener('keydown', handleGlobalKeyDown);
    }, [readOnly, isThinking, handleStopThinking, isMobile]);

    return (
        <Form {...form}>
            {showUsage && (
                <Usage
                    points={usage.remainingPoints}
                    msBeforeNext={usage.msBeforeNext}
                    plan={usage.plan}
                    totalCredits={usage.totalCredits}
                />
            )}
            {readOnly && (
                <p className="mb-2 text-xs font-medium text-muted-foreground">
                    You have view access to this project
                </p>
            )}
            <form
                onSubmit={form.handleSubmit(onSubmit)}
                {...(readOnly ? {} : references.dropProps)}
                className={cn(
                    "relative rounded-[20px] bg-card shadow-[inset_0_0_0_1px_var(--border),0_8px_24px_-16px_rgba(11,27,51,.3)]",
                    readOnly && "opacity-75",
                    !readOnly && (isFocused || references.dragging) && "ring-2 ring-ring/60"
                )}
                onKeyDown={(e) => {
                    if (readOnly) return;
                    if (slashOpen) {
                        if (e.key === "ArrowDown") {
                            e.preventDefault();
                            setSlashIndex((i) => (i + 1) % slashItems.length);
                            return;
                        }
                        if (e.key === "ArrowUp") {
                            e.preventDefault();
                            setSlashIndex((i) => (i - 1 + slashItems.length) % slashItems.length);
                            return;
                        }
                        if (e.key === "Escape") {
                            e.preventDefault();
                            setDismissedSlashValue(rawValue);
                            return;
                        }
                        if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) {
                            e.preventDefault();
                            e.stopPropagation();
                            slashItems[safeSlashIndex]?.run();
                            return;
                        }
                    }
                    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !isMobile) {
                        e.preventDefault();
                        e.stopPropagation();
                        if (isThinking) {
                            handleStopThinking();
                        } else {
                            form.handleSubmit(onSubmit)(e);
                        }
                    }
                }}
            >
                {slashOpen && (
                    <div
                        role="listbox"
                        aria-label="Slash commands for skills and MCP"
                        className="absolute right-0 bottom-full left-0 z-30 mb-2 max-h-64 overflow-y-auto rounded-2xl border border-border bg-popover p-1.5 shadow-float"
                    >
                        <p className="px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
                            Skills, MCP & settings · ↑↓ navigate · Enter to select
                        </p>
                        {slashItems.map((item, idx) => (
                            <button
                                key={item.id}
                                type="button"
                                role="option"
                                aria-selected={idx === safeSlashIndex}
                                onMouseDown={(e) => {
                                    e.preventDefault();
                                    item.run();
                                }}
                                onMouseEnter={() => setSlashIndex(idx)}
                                className={cn(
                                    "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs transition-colors",
                                    idx === safeSlashIndex ? "bg-muted text-foreground" : "text-foreground/90 hover:bg-muted/60",
                                )}
                            >
                                <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-card border border-border text-muted-foreground">
                                    {item.kind === "mcp" ? (
                                        <ServerIcon className="size-3.5" aria-hidden />
                                    ) : item.kind === "skill" ? (
                                        <BookOpenIcon className="size-3.5" aria-hidden />
                                    ) : item.command === "/settings" ? (
                                        <SettingsIcon className="size-3.5" aria-hidden />
                                    ) : (
                                        <BlocksIcon className="size-3.5" aria-hidden />
                                    )}
                                </span>
                                <span className="min-w-0 flex-1">
                                    <span className="flex items-center gap-2">
                                        <span className="truncate font-medium">{item.label}</span>
                                        <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">
                                            {item.command}
                                        </span>
                                    </span>
                                    <span className="block truncate text-[11px] text-muted-foreground">
                                        {item.subtitle}
                                    </span>
                                </span>
                                {item.active && (
                                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-success-soft px-2 py-0.5 text-[10.5px] font-semibold text-success-strong">
                                        <CheckIcon className="size-3" aria-hidden />
                                        On
                                    </span>
                                )}
                            </button>
                        ))}
                    </div>
                )}
                <label htmlFor={`message-${projectId}`} className="sr-only">
                    Ask for a change
                </label>
                <AttachmentTray state={references} />
                {pickedElement && (
                    <PickedElementChip
                        element={pickedElement}
                        onClear={() => onClearPickedElement?.()}
                    />
                )}
                <div className="px-3.5 pt-3 pb-1.5">
                    <FormField
                        control={form.control}
                        name="value"
                        render={({ field }) => (
                            <TextareaAutosize
                                id={`message-${projectId}`}
                                minRows={2}
                                maxRows={8}
                                {...field}
                                disabled={readOnly}
                                readOnly={isThinking || readOnly}
                                className={cn(
                                    "w-full resize-none border-none bg-transparent text-[15px] leading-relaxed outline-none",
                                    "placeholder:text-muted-foreground",
                                    (isThinking || readOnly) && "cursor-not-allowed text-muted-foreground"
                                )}
                                onFocus={() => setIsFocused(true)}
                                onBlur={() => setIsFocused(false)}
                                onPaste={readOnly ? undefined : references.onPaste}
                                placeholder={
                                    readOnly
                                        ? "You have view access to this project"
                                        : isThinking
                                          ? "Nova is working on it"
                                          : "Ask for a change, or type / for skills & MCP"
                                }
                            />
                        )}
                    />
                </div>

                {/* The pickers wrap onto a second line in a narrow chat panel; they
                    cannot shrink, and on one line they ran under the Send button. */}
                <div className="@container flex items-end justify-between gap-2 px-3 pb-3 pt-1.5">
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                        <AttachButton
                            state={references}
                            disabled={isThinking}
                            attachmentsDisabled={readOnly}
                            extraItems={
                                <>
                                    {isOwner && (
                                        <DropdownMenuItem
                                            className="cursor-pointer gap-3 rounded-xl py-2"
                                            onSelect={() => openSettings("extensions")}
                                        >
                                            <BlocksIcon className="size-4" aria-hidden />
                                            <span className="flex min-w-0 flex-1 flex-col">
                                                <span className="flex items-center justify-between gap-2 font-medium">
                                                    <span>Skills & MCP</span>
                                                    {activeExtensionCount > 0 && (
                                                        <span className="rounded-full bg-muted px-1.5 py-px font-mono text-[10.5px] text-muted-foreground">
                                                            {activeExtensionCount} on
                                                        </span>
                                                    )}
                                                </span>
                                                <span className="text-xs text-muted-foreground">
                                                    Toggle skills or connect MCP servers
                                                </span>
                                            </span>
                                        </DropdownMenuItem>
                                    )}
                                    <DropdownMenuItem
                                        className="cursor-pointer gap-3 rounded-xl py-2"
                                        onSelect={() => openSettings("team")}
                                    >
                                        <SettingsIcon className="size-4" aria-hidden />
                                        <span className="flex flex-col">
                                            <span className="font-medium">Project settings</span>
                                            <span className="text-xs text-muted-foreground">
                                                {isOwner ? "Team, backend, skills & secrets" : "Team members"}
                                            </span>
                                        </span>
                                    </DropdownMenuItem>
                                </>
                            }
                        />
                        <ModelSelector
                            value={project.model || "gpt-4o-mini"}
                            onChange={(model) => updateModel.mutate({ id: projectId, model })}
                            disabled={updateModel.isPending || isThinking || readOnly}
                        />
                        <EffortSelector
                            model={project.model || "gpt-4o-mini"}
                            value={effort}
                            onChange={setEffort}
                            disabled={isThinking || readOnly}
                        />
                        {/* Shown only when this row has room for it: sized by the viewport, it
                            squeezed into a column and ran under the Send/Stop button in the narrow chat panel. */}
                        <p className={cn("hidden shrink-0 items-center gap-1.5 whitespace-nowrap font-mono text-xs text-muted-foreground", !isMobile && "@3xl:flex")}>
                            <kbd className="rounded-md border border-border bg-muted px-1.5 py-0.5 font-mono text-[11px]">Ctrl or Cmd + Enter</kbd>
                            to {isThinking ? "stop" : "send"}
                        </p>
                    </div>

                    {isThinking && !readOnly ? (
                        <Button
                            type="button"
                            onClick={handleStopThinking}
                            disabled={isCancelling}
                            variant="outline"
                            className="h-9 shrink-0 gap-2 rounded-full border border-destructive px-4 text-destructive hover:bg-muted hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring"
                        >
                            {isCancelling ? (
                                <>
                                    <Loader2Icon className="size-4 animate-spin" aria-hidden />
                                    <span>Stopping</span>
                                </>
                            ) : (
                                <>
                                    <Square className="size-3.5" fill="currentColor" aria-hidden />
                                    <span>Stop</span>
                                </>
                            )}
                        </Button>
                    ) : (
                        <Button
                            type="submit"
                            disabled={isButtonDisabled}
                            className="h-9 shrink-0 gap-2 rounded-full bg-primary px-4 text-sm font-bold text-primary-foreground hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                        >
                            Send
                            <ArrowUpIcon className="size-4" aria-hidden />
                        </Button>
                    )}
                </div>
            </form>

            <ProjectSettingsDialog
                projectId={project.id}
                projectName={project.name}
                role={project.role}
                open={settingsOpen}
                initialTab={settingsTab}
                onOpenChange={setSettingsOpen}
            />
        </Form>
    );
};
