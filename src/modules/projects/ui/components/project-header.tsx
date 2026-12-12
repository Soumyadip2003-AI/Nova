"use client";

import { toast } from "sonner";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useRef, useEffect } from "react";
import { useTheme } from "next-themes";
import { Logo } from "@/components/logo";
import { useSuspenseQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
    ChevronDownIcon,
    ChevronLeftIcon,
    SunIcon,
    MoonIcon,
    MonitorIcon,
    PencilIcon,
    CopyPlusIcon,
    CheckIcon,
    XIcon,
    SettingsIcon,
} from "lucide-react";
import { useTRPC } from "@/trpc/client";
import { ModelSelector } from "@/components/model-selector";
import { ProjectSettingsDialog } from "./project-settings-dialog";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuPortal,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuSeparator,
    DropdownMenuSub,
    DropdownMenuSubContent,
    DropdownMenuSubTrigger,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface Props {
    projectId: string;
}

const iconTile = "flex size-8 items-center justify-center rounded-xl bg-muted";

export const ProjectHeader = ({ projectId }: Props) => {
    const trpc = useTRPC();
    const router = useRouter();
    const queryClient = useQueryClient();
    const { data: project } = useSuspenseQuery(
        trpc.projects.getOne.queryOptions({ id: projectId })
    );
    const { setTheme, theme } = useTheme();
    const [isRenaming, setIsRenaming] = useState(false);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [draftName, setDraftName] = useState(project.name);
    const renameInputRef = useRef<HTMLInputElement>(null);
    const canEdit = project.role === "OWNER" || project.role === "EDITOR";

    useEffect(() => {
        if (isRenaming) {
            renameInputRef.current?.focus();
            renameInputRef.current?.select();
        }
    }, [isRenaming]);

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

    const renameProject = useMutation(
        trpc.projects.rename.mutationOptions({
            onSuccess: () => {
                queryClient.invalidateQueries(trpc.projects.getOne.queryOptions({ id: projectId }));
                queryClient.invalidateQueries({ queryKey: trpc.projects.getMany.queryKey() });
                setIsRenaming(false);
                toast.success("Project renamed");
            },
            onError: (error) => toast.error(error.message),
        })
    );

    const duplicateProject = useMutation(
        trpc.projects.duplicate.mutationOptions({
            onSuccess: (copy) => {
                queryClient.invalidateQueries({ queryKey: trpc.projects.getMany.queryKey() });
                toast.success("Project duplicated");
                router.push(`/projects/${copy.id}`);
            },
            onError: (error) => toast.error(error.message),
        })
    );

    const submitRename = () => {
        const trimmed = draftName.trim();
        if (!trimmed || trimmed === project.name) {
            setIsRenaming(false);
            setDraftName(project.name);
            return;
        }
        renameProject.mutate({ id: projectId, name: trimmed });
    };

    const model = project.model || "gpt-4o-mini";
    const onModelChange = (next: string) => updateModel.mutate({ id: projectId, model: next });

    return (
        <div className="flex min-w-0 flex-1 items-center gap-2 md:gap-4">
            <h1 className="sr-only">{project.name}</h1>
            {isRenaming ? (
                <form
                    onSubmit={(e) => {
                        e.preventDefault();
                        submitRename();
                    }}
                    className="flex min-w-0 items-center gap-1.5"
                >
                    <Logo size={22} />
                    <input
                        ref={renameInputRef}
                        type="text"
                        value={draftName}
                        maxLength={80}
                        aria-label="Project name"
                        disabled={renameProject.isPending}
                        onChange={(e) => setDraftName(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === "Escape") {
                                setIsRenaming(false);
                                setDraftName(project.name);
                            }
                        }}
                        className="h-8 w-40 rounded-lg border border-border bg-muted px-2.5 text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-56"
                    />
                    <button
                        type="submit"
                        disabled={renameProject.isPending}
                        aria-label="Save name"
                        className="inline-flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground hover:bg-primary/90"
                    >
                        <CheckIcon className="size-4" aria-hidden />
                    </button>
                    <button
                        type="button"
                        disabled={renameProject.isPending}
                        aria-label="Cancel rename"
                        onClick={() => {
                            setIsRenaming(false);
                            setDraftName(project.name);
                        }}
                        className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                        <XIcon className="size-4" aria-hidden />
                    </button>
                </form>
            ) : (
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <button
                        type="button"
                        className="group flex min-w-0 items-center gap-2.5 rounded-xl px-1.5 py-1 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                        <Logo size={22} />
                        <span className="truncate text-base font-bold tracking-[-0.02em] max-w-[10rem] sm:max-w-[16rem]">
                            {project.name}
                        </span>
                        <ChevronDownIcon
                            className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground"
                            aria-hidden
                        />
                        <span className="sr-only">Project menu</span>
                    </button>
                </DropdownMenuTrigger>

                <DropdownMenuContent
                    side="bottom"
                    align="start"
                    className="w-60 rounded-2xl border border-border p-1.5"
                >
                    <DropdownMenuItem asChild className="cursor-pointer gap-3 rounded-xl py-2">
                        <Link href="/">
                            <span className={iconTile}>
                                <ChevronLeftIcon className="size-4" aria-hidden />
                            </span>
                            <span className="flex flex-col">
                                <span className="font-medium">All projects</span>
                                <span className="text-xs text-muted-foreground">Back to your projects</span>
                            </span>
                        </Link>
                    </DropdownMenuItem>

                    <DropdownMenuSeparator />

                    {canEdit && (
                        <>
                            <DropdownMenuItem
                                className="cursor-pointer gap-3 rounded-xl py-2"
                                onSelect={() => {
                                    setDraftName(project.name);
                                    setIsRenaming(true);
                                }}
                            >
                                <span className={iconTile}>
                                    <PencilIcon className="size-4" aria-hidden />
                                </span>
                                <span className="flex flex-col">
                                    <span className="font-medium">Rename</span>
                                    <span className="text-xs text-muted-foreground">Change project title</span>
                                </span>
                            </DropdownMenuItem>

                            <DropdownMenuItem
                                className="cursor-pointer gap-3 rounded-xl py-2"
                                disabled={duplicateProject.isPending}
                                onSelect={() => duplicateProject.mutate({ id: projectId })}
                            >
                                <span className={iconTile}>
                                    <CopyPlusIcon className="size-4" aria-hidden />
                                </span>
                                <span className="flex flex-col">
                                    <span className="font-medium">
                                        {duplicateProject.isPending ? "Duplicating…" : "Duplicate project"}
                                    </span>
                                    <span className="text-xs text-muted-foreground">Fork latest snapshot</span>
                                </span>
                            </DropdownMenuItem>
                        </>
                    )}

                    <DropdownMenuItem
                        className="cursor-pointer gap-3 rounded-xl py-2"
                        onSelect={() => setSettingsOpen(true)}
                    >
                        <span className={iconTile}>
                            <SettingsIcon className="size-4" aria-hidden />
                        </span>
                        <span className="flex flex-col">
                            <span className="font-medium">Project settings</span>
                            <span className="text-xs text-muted-foreground">
                                {project.role === "OWNER" ? "Team, backend, skills & secrets" : "Team members"}
                            </span>
                        </span>
                    </DropdownMenuItem>

                    <DropdownMenuSeparator />

                    <DropdownMenuSub>
                        <DropdownMenuSubTrigger className="gap-3 rounded-xl py-2">
                            <span className={iconTile}>
                                {theme === "dark" ? (
                                    <MoonIcon className="size-4" aria-hidden />
                                ) : theme === "light" ? (
                                    <SunIcon className="size-4" aria-hidden />
                                ) : (
                                    <MonitorIcon className="size-4" aria-hidden />
                                )}
                            </span>
                            <span className="flex flex-col">
                                <span className="font-medium">Appearance</span>
                                <span className="text-xs text-muted-foreground">
                                    {theme === "dark" ? "Dark" : theme === "light" ? "Light" : "System"}
                                </span>
                            </span>
                        </DropdownMenuSubTrigger>
                        <DropdownMenuPortal>
                            <DropdownMenuSubContent className="rounded-2xl border border-border p-1.5">
                                <DropdownMenuRadioGroup value={theme} onValueChange={setTheme}>
                                    <DropdownMenuRadioItem value="light" className="gap-2 rounded-xl py-2">
                                        <SunIcon className="size-4" aria-hidden />
                                        <span>Light</span>
                                    </DropdownMenuRadioItem>
                                    <DropdownMenuRadioItem value="dark" className="gap-2 rounded-xl py-2">
                                        <MoonIcon className="size-4" aria-hidden />
                                        <span>Dark</span>
                                    </DropdownMenuRadioItem>
                                    <DropdownMenuRadioItem value="system" className="gap-2 rounded-xl py-2">
                                        <MonitorIcon className="size-4" aria-hidden />
                                        <span>System</span>
                                    </DropdownMenuRadioItem>
                                </DropdownMenuRadioGroup>
                            </DropdownMenuSubContent>
                        </DropdownMenuPortal>
                    </DropdownMenuSub>

                </DropdownMenuContent>
            </DropdownMenu>
            )}

            {/* Tablet screens: show compact picker beside menu; phones use the chat composer picker */}
            <div className="hidden min-w-0 sm:block md:hidden">
                <ModelSelector
                    value={model}
                    onChange={onModelChange}
                    disabled={updateModel.isPending || !canEdit}
                    className="max-w-[9rem]"
                />
            </div>

            <div className="hidden items-center gap-2 text-sm md:flex">
                <label htmlFor="project-model" className="text-muted-foreground">
                    Model
                </label>
                <ModelSelector
                    id="project-model"
                    value={model}
                    onChange={onModelChange}
                    disabled={updateModel.isPending || !canEdit}
                />
            </div>

            <ProjectSettingsDialog
                projectId={project.id}
                projectName={project.name}
                role={project.role}
                open={settingsOpen}
                onOpenChange={setSettingsOpen}
            />
        </div>
    );
};
