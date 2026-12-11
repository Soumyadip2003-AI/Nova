"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import TextareaAutosize from "react-textarea-autosize";
import { z } from "zod";
import { toast } from "sonner";
import { useState, useEffect, useCallback } from "react";
import { ArrowUpIcon, Loader2Icon, Square } from "lucide-react";
import { useMutation, useQueryClient, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { useTRPC } from "@/trpc/client";
import { Button } from "@/components/ui/button";
import { Form, FormField } from "@/components/ui/form";
import { Usage } from "./usage";
import { useIsMobile } from "@/hooks/use-mobile";
import { useRouter } from "next/navigation";
import { EffortSelector, ModelSelector, useEffort } from "@/components/model-selector";
import { AttachButton, AttachmentTray, useAttachments } from "@/components/attachments";
import { PickedElementChip, formatPromptWithTarget, type PickedElement } from "./element-picker";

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
    const [effort, setEffort] = useEffort();
    const isMobile = useIsMobile();
    const references = useAttachments();

    // Fetch project data for model selection
    const { data: project } = useSuspenseQuery(
        trpc.projects.getOne.queryOptions({ id: projectId })
    );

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
                    "rounded-[20px] bg-card shadow-[inset_0_0_0_1px_var(--border),0_8px_24px_-16px_rgba(11,27,51,.3)]",
                    readOnly && "opacity-75",
                    !readOnly && (isFocused || references.dragging) && "ring-2 ring-ring/60"
                )}
                onKeyDown={(e) => {
                    if (readOnly) return;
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
                                          : "Ask for a change, in plain words"
                                }
                            />
                        )}
                    />
                </div>

                {/* The pickers wrap onto a second line in a narrow chat panel; they
                    cannot shrink, and on one line they ran under the Send button. */}
                <div className="@container flex items-end justify-between gap-2 px-3 pb-3 pt-1.5">
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                        <AttachButton state={references} disabled={isThinking || readOnly} />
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
        </Form>
    );
};
