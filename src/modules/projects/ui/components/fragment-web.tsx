"use client";

import { Fragment } from "@/generated/prisma";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useTRPC } from "@/trpc/client";
import {
    ExternalLinkIcon,
    RefreshCcwIcon,
    CopyIcon,
    CheckIcon,
    GlobeIcon,
    Loader2Icon,
    MonitorIcon,
    TabletIcon,
    SmartphoneIcon,
    TerminalIcon,
    XIcon,
    MousePointerClickIcon,
} from "lucide-react";
import type { PickedElement } from "./element-picker";
import { cn } from "@/lib/utils";

type ViewportMode = "desktop" | "tablet" | "mobile";

const VIEWPORTS: Array<{ id: ViewportMode; label: string; width?: number; icon: typeof MonitorIcon }> = [
    { id: "desktop", label: "Desktop view", icon: MonitorIcon },
    { id: "tablet", label: "Tablet view (768px)", width: 768, icon: TabletIcon },
    { id: "mobile", label: "Mobile view (390px)", width: 390, icon: SmartphoneIcon },
];
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/hint";

interface Props {
    data: Fragment;
    onFetchLogs?: () => Promise<{ alive: boolean; logs: string }>;
    hasDbSnapshot?: boolean;
    onPickElement?: (element: PickedElement) => void;
}

const iconButton =
    "size-9 rounded-xl p-0 text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring";

export function FragmentWeb({ data, onFetchLogs, hasDbSnapshot, onPickElement }: Props) {
    const trpc = useTRPC();
    const queryClient = useQueryClient();
    const [pickerActive, setPickerActive] = useState(false);
    const [quickTarget, setQuickTarget] = useState("");

    useEffect(() => {
        if (!pickerActive || !onPickElement) return;
        const onMessage = (event: MessageEvent) => {
            const payload = event.data as { type?: string; element?: PickedElement } | null;
            if (payload?.type === "nova:element-picked" && payload.element?.selector) {
                onPickElement(payload.element);
                setPickerActive(false);
            }
        };
        window.addEventListener("message", onMessage);
        return () => window.removeEventListener("message", onMessage);
    }, [pickerActive, onPickElement]);
    // The URL changes when a stopped preview is started again.
    const [url, setUrl] = useState(data.sandboxUrl);
    const [fragmentKey, setFragmentKey] = useState(0);
    // Sandboxes stop after a few minutes: check when the preview opens and when
    // the tab regains focus. (A check every minute kept the database awake.)
    const alive = useQuery({
        ...trpc.projects.previewAlive.queryOptions({ fragmentId: data.id }),
        refetchOnWindowFocus: true,
        staleTime: 60_000,
    });
    const isStopped = alive.data?.alive === false;
    const restart = useMutation(trpc.projects.restartPreview.mutationOptions({
        onSuccess: (fragment) => {
            setUrl(fragment.sandboxUrl);
            setFragmentKey((k) => k + 1);
            setIsLoading(true);
            queryClient.setQueryData(
                trpc.projects.previewAlive.queryKey({ fragmentId: data.id }),
                { alive: true },
            );
        },
        onError: (error) => toast.error(error.message),
    }));
    const [copied, setCopied] = useState(false);
    const [loadError, setLoadError] = useState(false);
    const [isLoading, setIsLoading] = useState(!!url);
    const [viewport, setViewport] = useState<ViewportMode>("desktop");
    const activeViewport = VIEWPORTS.find((v) => v.id === viewport) ?? VIEWPORTS[0];
    const [logsOpen, setLogsOpen] = useState(false);
    const [logsLoading, setLogsLoading] = useState(false);
    const [logsData, setLogsData] = useState<{ alive: boolean; logs: string } | null>(null);
    const [logsError, setLogsError] = useState<string | null>(null);
    const [logsCopied, setLogsCopied] = useState(false);

    const fetchLogs = async () => {
        if (!onFetchLogs) return;
        setLogsLoading(true);
        setLogsError(null);
        try {
            const result = await onFetchLogs();
            setLogsData(result);
        } catch (error) {
            setLogsError(error instanceof Error ? error.message : "Could not load logs");
        } finally {
            setLogsLoading(false);
        }
    };

    const handleToggleLogs = () => {
        if (logsOpen) {
            setLogsOpen(false);
            return;
        }
        setLogsOpen(true);
        void fetchLogs();
    };

    const handleCopyLogs = async () => {
        if (!logsData?.logs) return;
        try {
            await navigator.clipboard.writeText(logsData.logs);
            setLogsCopied(true);
            setTimeout(() => setLogsCopied(false), 2000);
        } catch (error) {
            console.error("Failed to copy logs:", error);
        }
    };

    const onRefresh = () => {
        setFragmentKey((prev) => prev + 1);
        setLoadError(false);
        setIsLoading(true);
    };

    const handleCopy = async () => {
        if (!url) return;
        try {
            await navigator.clipboard.writeText(url);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch (error) {
            console.error("Failed to copy URL:", error);
        }
    };

    return (
        <div className="flex h-full w-full flex-col bg-card">
            {/* Toolbar */}
            <div className="flex items-center gap-1.5 border-b border-border p-2">
                <Hint text="Reload preview" side="bottom" align="start">
                    <Button
                        size="sm"
                        variant="ghost"
                        onClick={onRefresh}
                        aria-label="Reload preview"
                        className={iconButton}
                    >
                        <RefreshCcwIcon className="size-4" aria-hidden />
                    </Button>
                </Hint>

                <div className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-xl bg-muted px-3">
                    <GlobeIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
                        {url}
                    </span>
                    {hasDbSnapshot && (
                        <span className="shrink-0 rounded-full border border-border bg-card px-2 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
                            DB saved
                        </span>
                    )}
                </div>

                <div
                    role="group"
                    aria-label="Preview viewport size"
                    className="hidden h-9 shrink-0 items-center rounded-full bg-muted p-0.5 sm:inline-flex"
                >
                    {VIEWPORTS.map(({ id, label, icon: Icon }) => {
                        const active = viewport === id;
                        return (
                            <Hint key={id} text={label} side="bottom">
                                <button
                                    type="button"
                                    onClick={() => setViewport(id)}
                                    aria-label={label}
                                    aria-pressed={active}
                                    className={cn(
                                        "inline-flex size-8 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                        active
                                            ? "bg-card text-foreground shadow-[0_1px_3px_rgba(11,27,51,.14)]"
                                            : "text-muted-foreground hover:text-foreground",
                                    )}
                                >
                                    <Icon className="size-4" aria-hidden />
                                </button>
                            </Hint>
                        );
                    })}
                </div>

                {onPickElement && (
                    <Hint text={pickerActive ? "Cancel element picker" : "Pick element for chat"} side="bottom">
                        <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setPickerActive((prev) => !prev)}
                            aria-label={pickerActive ? "Cancel element picker" : "Pick element for chat"}
                            aria-pressed={pickerActive}
                            className={cn(iconButton, pickerActive && "bg-accent text-accent-foreground")}
                        >
                            <MousePointerClickIcon className="size-4" aria-hidden />
                        </Button>
                    </Hint>
                )}

                {onFetchLogs && (
                    <Hint text={logsOpen ? "Hide server logs" : "Server logs"} side="bottom">
                        <Button
                            size="sm"
                            variant="ghost"
                            onClick={handleToggleLogs}
                            aria-label={logsOpen ? "Hide server logs" : "Show server logs"}
                            aria-expanded={logsOpen}
                            className={cn(iconButton, logsOpen && "bg-muted")}
                        >
                            <TerminalIcon className="size-4" aria-hidden />
                        </Button>
                    </Hint>
                )}

                <Hint text={copied ? "Copied" : "Copy link"} side="bottom">
                    <Button
                        size="sm"
                        variant="ghost"
                        onClick={handleCopy}
                        disabled={!url}
                        aria-label={copied ? "Link copied" : "Copy link"}
                        className={iconButton}
                    >
                        {copied ? (
                            <CheckIcon className="size-4 text-success-strong" aria-hidden />
                        ) : (
                            <CopyIcon className="size-4" aria-hidden />
                        )}
                    </Button>
                </Hint>

                <Hint text="Open in new tab" side="bottom" align="end">
                    <Button
                        size="sm"
                        variant="ghost"
                        disabled={!url}
                        aria-label="Open in new tab"
                        onClick={() => {
                            if (url) {
                                window.open(url, "_blank");
                            }
                        }}
                        className={iconButton}
                    >
                        <ExternalLinkIcon className="size-4" aria-hidden />
                    </Button>
                </Hint>
                <span className="sr-only" aria-live="polite">
                    {copied ? "Link copied" : ""}
                </span>
            </div>

            {/* Element picker banner */}
            {pickerActive && onPickElement && (
                <form
                    onSubmit={(e) => {
                        e.preventDefault();
                        const text = quickTarget.trim();
                        if (!text) return;
                        onPickElement({ tag: "element", text, selector: text });
                        setQuickTarget("");
                        setPickerActive(false);
                    }}
                    className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-accent/60 px-3 py-2 text-xs text-accent-foreground"
                >
                    <span>Click an element in the preview or describe the section to target:</span>
                    <div className="flex items-center gap-1.5">
                        <input
                            type="text"
                            value={quickTarget}
                            onChange={(e) => setQuickTarget(e.target.value)}
                            placeholder="e.g. header navbar, hero CTA"
                            className="h-7 w-44 rounded-full border border-border bg-card px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        />
                        <button
                            type="submit"
                            className="h-7 rounded-full bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                        >
                            Target
                        </button>
                    </div>
                </form>
            )}

            {/* Preview area */}
            <div className="relative min-h-0 flex-1">
                {isStopped ? (
                    <div className="flex h-full w-full flex-col items-center justify-center p-8 text-center" role="status">
                        <span className="mb-5 flex size-12 items-center justify-center rounded-full bg-accent text-accent-foreground">
                            <GlobeIcon className="size-5" aria-hidden />
                        </span>
                        <h3 className="text-lg font-bold">This preview has stopped</h3>
                        <p className="mt-2 mb-6 max-w-xs text-sm text-muted-foreground">
                            Previews pause after a few minutes. Your code is saved; start it again in a few seconds. This does not use a credit.
                        </p>
                        <Button
                            onClick={() => restart.mutate({ fragmentId: data.id })}
                            disabled={restart.isPending}
                            className="h-10 gap-2 rounded-full px-5 font-bold focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                        >
                            {restart.isPending ? (
                                <Loader2Icon className="size-4 animate-spin" aria-hidden />
                            ) : (
                                <RefreshCcwIcon className="size-4" aria-hidden />
                            )}
                            {restart.isPending ? "Starting" : "Start preview again"}
                        </Button>
                    </div>
                ) : loadError ? (
                    <div className="flex h-full w-full flex-col items-center justify-center p-8 text-center" role="alert">
                        <span className="mb-5 flex size-12 items-center justify-center rounded-xl bg-destructive-soft">
                            <GlobeIcon className="size-5 text-destructive" aria-hidden />
                        </span>
                        <h3 className="text-lg font-bold">The preview did not load</h3>
                        <p className="mt-2 mb-6 max-w-xs text-sm text-muted-foreground">
                            Your app may still be starting. Reload to try again.
                        </p>
                        <Button
                            onClick={onRefresh}
                            className="h-10 gap-2 rounded-xl px-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                        >
                            <RefreshCcwIcon className="size-4" aria-hidden />
                            Try again
                        </Button>
                    </div>
                ) : (
                    <>
                        {/* Also wait for the liveness check: a stopped sandbox otherwise
                            flashes E2B's raw "502 sandbox not found" page first. */}
                        {(isLoading || alive.isPending) && (
                            <div
                                className="absolute inset-0 z-10 flex items-center justify-center bg-card"
                                role="status"
                            >
                                <div className="flex flex-col items-center gap-3">
                                    <Loader2Icon className="size-6 animate-spin text-muted-foreground" aria-hidden />
                                    <span className="text-sm text-muted-foreground">Loading preview</span>
                                </div>
                            </div>
                        )}

                        {url ? (
                            <div
                                className={cn(
                                    "flex h-full w-full flex-col items-center overflow-auto",
                                    viewport !== "desktop" && "bg-muted px-4 py-3",
                                )}
                            >
                                {activeViewport.width && (
                                    <span className="mb-2 shrink-0 font-mono text-[11px] text-muted-foreground">
                                        {activeViewport.width} px
                                    </span>
                                )}
                                <iframe
                                    key={fragmentKey}
                                    style={activeViewport.width ? { width: `${activeViewport.width}px` } : undefined}
                                    className={cn(
                                        "min-h-0 flex-1 bg-white transition-[width] duration-200",
                                        viewport === "desktop" && "h-full w-full",
                                        viewport === "tablet" && "max-w-full rounded-xl border border-border shadow-sm",
                                        viewport === "mobile" && "max-w-full rounded-2xl border border-border shadow-sm",
                                    )}
                                    sandbox="allow-forms allow-scripts allow-same-origin"
                                    loading="lazy"
                                    src={url}
                                    onLoad={() => setIsLoading(false)}
                                    onError={() => {
                                        setLoadError(true);
                                        setIsLoading(false);
                                    }}
                                    title="Preview of your app"
                                />
                            </div>
                        ) : (
                            <div className="flex h-full items-center justify-center p-8">
                                <p className="text-sm text-muted-foreground">This version has no preview link.</p>
                            </div>
                        )}
                    </>
                )}
            </div>

            {/* Collapsible server logs drawer */}
            {onFetchLogs && logsOpen && (
                <div
                    role="region"
                    aria-label="Sandbox server logs"
                    className="flex h-48 shrink-0 flex-col border-t border-border bg-card"
                >
                    <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-1.5">
                        <div className="flex items-center gap-2">
                            <TerminalIcon className="size-3.5 text-muted-foreground" aria-hidden />
                            <span className="text-xs font-medium text-foreground">Server logs</span>
                            {logsData && !logsData.alive && (
                                <span className="rounded-full border border-border bg-muted px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                                    Stopped
                                </span>
                            )}
                        </div>
                        <div className="flex items-center gap-1">
                            <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => void fetchLogs()}
                                disabled={logsLoading}
                                className="h-7 gap-1.5 rounded-full px-2.5 text-xs text-muted-foreground hover:text-foreground"
                            >
                                <RefreshCcwIcon
                                    className={cn("size-3.5", logsLoading && "animate-spin")}
                                    aria-hidden
                                />
                                Refresh
                            </Button>
                            <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => void handleCopyLogs()}
                                disabled={!logsData?.logs}
                                className="h-7 gap-1.5 rounded-full px-2.5 text-xs text-muted-foreground hover:text-foreground"
                            >
                                {logsCopied ? (
                                    <CheckIcon className="size-3.5 text-success-strong" aria-hidden />
                                ) : (
                                    <CopyIcon className="size-3.5" aria-hidden />
                                )}
                                {logsCopied ? "Copied" : "Copy"}
                            </Button>
                            <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                onClick={() => setLogsOpen(false)}
                                aria-label="Close server logs"
                                className="size-7 rounded-full text-muted-foreground hover:text-foreground"
                            >
                                <XIcon className="size-3.5" aria-hidden />
                            </Button>
                        </div>
                    </div>
                    <div className="min-h-0 flex-1 overflow-auto p-3 font-mono text-xs text-foreground">
                        {logsLoading && !logsData ? (
                            <div className="flex items-center gap-2 text-muted-foreground">
                                <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                                <span>Loading logs...</span>
                            </div>
                        ) : logsError ? (
                            <p className="text-destructive">{logsError}</p>
                        ) : logsData && !logsData.alive ? (
                            <p className="text-muted-foreground">
                                Sandbox is stopped. Start the preview again to view live server logs.
                            </p>
                        ) : logsData?.logs?.trim() ? (
                            <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-5">
                                {logsData.logs}
                            </pre>
                        ) : (
                            <p className="text-muted-foreground">No server log output yet.</p>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
