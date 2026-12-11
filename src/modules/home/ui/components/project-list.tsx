"use client";

import { useTRPC } from "@/trpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { Loader2Icon, ClockIcon, TrashIcon, SearchIcon, XIcon, ChevronDownIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

// Each project gets a stable soft colour tile, from the example gallery palette.
const TILES = [
    { background: "#ffe8d6", color: "#9a3412" },
    { background: "#e8e6ff", color: "#4b2fd6" },
    { background: "#d9f3ec", color: "#0c7a4f" },
    { background: "#fde2ec", color: "#be185d" },
    { background: "#dff3fb", color: "#0e7490" },
];
const tileFor = (key: string) => {
    let hash = 0;
    for (const ch of key) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    return TILES[hash % TILES.length];
};

export const ProjectList = () => {
    const trpc = useTRPC();
    const queryClient = useQueryClient();
    const [deleteId, setDeleteId] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useState("");
    const [sortBy, setSortBy] = useState<"updated" | "newest" | "name">("updated");

    const { data: projects, isLoading } = useQuery(
        trpc.projects.getMany.queryOptions()
    );

    const visibleProjects = useMemo(() => {
        if (!projects) return [];
        const q = searchQuery.trim().toLowerCase();
        const filtered = q
            ? projects.filter((p) => {
                  const title = (p.name || p.messages[0]?.content || "").toLowerCase();
                  return title.includes(q);
              })
            : projects;

        return [...filtered].sort((a, b) => {
            if (sortBy === "name") {
                return (a.name || "").localeCompare(b.name || "");
            }
            if (sortBy === "newest") {
                return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
            }
            return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
        });
    }, [projects, searchQuery, sortBy]);

    const deleteMutation = useMutation(
        trpc.projects.remove.mutationOptions({
            onSuccess: () => {
                queryClient.invalidateQueries({ queryKey: trpc.projects.getMany.queryKey() });
                setDeleteId(null);
            },
        })
    );

    if (isLoading) {
        return (
            <div role="status" className="flex items-center gap-3 py-10 text-sm text-muted-foreground">
                <Loader2Icon className="size-5 animate-spin" aria-hidden="true" />
                Loading your projects…
            </div>
        );
    }

    if (!projects || projects.length === 0) {
        return null;
    }

    return (
        <section aria-labelledby="projects-title" className="space-y-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 id="projects-title" className="text-[28px] font-bold tracking-[-0.03em]">
                    Your projects
                </h2>
                <p className="text-sm font-medium text-muted-foreground">
                    {searchQuery.trim()
                        ? `${visibleProjects.length} of ${projects.length} projects`
                        : `${projects.length} project${projects.length !== 1 ? "s" : ""}`}
                </p>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <div className="relative flex-1">
                    <SearchIcon
                        className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
                        aria-hidden="true"
                    />
                    <input
                        type="search"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search projects…"
                        aria-label="Search projects"
                        className="h-10 w-full rounded-full border border-border bg-card pr-9 pl-10 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                    {searchQuery && (
                        <button
                            type="button"
                            onClick={() => setSearchQuery("")}
                            aria-label="Clear search"
                            className="absolute top-1/2 right-2.5 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                        >
                            <XIcon className="size-3.5" aria-hidden="true" />
                        </button>
                    )}
                </div>
                <div className="relative sm:w-48">
                    <select
                        aria-label="Sort projects"
                        value={sortBy}
                        onChange={(e) => setSortBy(e.target.value as "updated" | "newest" | "name")}
                        className="h-10 w-full appearance-none rounded-full border border-border bg-card pr-9 pl-4 text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                        <option value="updated">Recently updated</option>
                        <option value="newest">Newest created</option>
                        <option value="name">Name A–Z</option>
                    </select>
                    <ChevronDownIcon
                        className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-muted-foreground"
                        aria-hidden="true"
                    />
                </div>
            </div>

            {visibleProjects.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-2xl border border-border bg-card px-6 py-12 text-center">
                    <p className="text-sm font-medium text-foreground">
                        No projects match &ldquo;{searchQuery.trim()}&rdquo;
                    </p>
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setSearchQuery("")}
                        className="mt-3 rounded-full"
                    >
                        Clear search
                    </Button>
                </div>
            ) : (
            <ul className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {visibleProjects.map((project) => (
                    <li
                        key={project.id}
                        className={cn(
                            "group relative flex h-full flex-col gap-4 rounded-2xl border border-border bg-card p-5 transition-[transform,box-shadow]",
                            "hover:-translate-y-0.5 hover:border-transparent hover:shadow-float focus-within:shadow-float"
                        )}
                    >
                        <div className="flex items-start justify-between gap-3">
                            <span
                                aria-hidden="true"
                                className="grid size-10 shrink-0 place-items-center rounded-xl text-[15px] font-bold"
                                style={tileFor(project.name || project.id)}
                            >
                                {(project.name || project.messages[0]?.content || "N").trim().charAt(0).toUpperCase()}
                            </span>
                            <Link
                                href={`/projects/${project.id}`}
                                className={cn(
                                    "line-clamp-2 min-w-0 flex-1 font-bold leading-snug tracking-[-0.01em] text-foreground",
                                    "after:absolute after:inset-0 after:rounded-2xl after:content-['']",
                                    "focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring",
                                )}
                            >
                                {project.name || project.messages[0]?.content}
                            </Link>
                            {project.isOwner ? (
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    aria-label="Delete project"
                                    className={cn(
                                        "relative z-10 size-9 shrink-0 rounded-xl text-muted-foreground",
                                        "hover:bg-destructive-soft hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring"
                                    )}
                                    onClick={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        setDeleteId(project.id);
                                    }}
                                >
                                    <TrashIcon className="size-4" aria-hidden="true" />
                                </Button>
                            ) : (
                                <Badge variant="secondary" className="relative z-10 shrink-0 rounded-full">
                                    Shared
                                </Badge>
                            )}
                        </div>

                        <p className="mt-auto flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                            <ClockIcon className="size-3.5" aria-hidden="true" />
                            Updated{" "}
                            {formatDistanceToNow(new Date(project.updatedAt), {
                                addSuffix: true,
                            })}
                        </p>
                    </li>
                ))}
            </ul>
            )}

            <AlertDialog open={!!deleteId} onOpenChange={(open) => !open && setDeleteId(null)}>
                <AlertDialogContent className="rounded-2xl border border-border shadow-float">
                    <AlertDialogHeader>
                        <AlertDialogTitle className="text-xl">Delete this project?</AlertDialogTitle>
                        <AlertDialogDescription className="text-muted-foreground">
                            The project, its chat and every version will be removed for good. You cannot undo this.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter className="gap-2">
                        <AlertDialogCancel
                            disabled={deleteMutation.isPending}
                            className="rounded-xl"
                        >
                            Keep it
                        </AlertDialogCancel>
                        <AlertDialogAction
                            onClick={() => deleteId && deleteMutation.mutate({ id: deleteId })}
                            disabled={deleteMutation.isPending}
                            className="rounded-xl bg-destructive text-primary-foreground hover:bg-destructive/90"
                        >
                            {deleteMutation.isPending ? (
                                <>
                                    <Loader2Icon className="size-4 animate-spin" aria-hidden="true" />
                                    Deleting…
                                </>
                            ) : (
                                "Delete project"
                            )}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </section>
    );
};
