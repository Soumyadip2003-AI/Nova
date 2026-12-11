"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircleIcon, KeyRoundIcon, Loader2Icon, LockIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { useTRPC } from "@/trpc/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export interface ProjectSecretsPanelProps {
    projectId: string;
}

const ENV_KEY_REGEX = /^[A-Z][A-Z0-9_]{0,63}$/;
const RESERVED_ENV_NAMES = new Set([
    "PATH",
    "NODE_ENV",
    "NODE_OPTIONS",
    "PORT",
    "HOSTNAME",
]);

function isReservedEnvKey(key: string): boolean {
    return RESERVED_ENV_NAMES.has(key) || key.startsWith("NEXT_RUNTIME");
}

export function ProjectSecretsPanel({ projectId }: ProjectSecretsPanelProps) {
    const trpc = useTRPC();
    const queryClient = useQueryClient();

    const [keyInput, setKeyInput] = useState("");
    const [valueInput, setValueInput] = useState("");
    const [formError, setFormError] = useState<string | null>(null);
    const [deletingKey, setDeletingKey] = useState<string | null>(null);

    const listQuery = useQuery(trpc.env.list.queryOptions({ projectId }));

    const upsertMutation = useMutation(
        trpc.env.upsert.mutationOptions({
            onSuccess: (_data, variables) => {
                setKeyInput("");
                setValueInput("");
                setFormError(null);
                queryClient.invalidateQueries({
                    queryKey: trpc.env.list.queryKey({ projectId }),
                });
                queryClient.invalidateQueries({
                    queryKey: trpc.backend.getStatus.queryKey({ projectId }),
                });
                toast.success(`Saved ${variables.key}`);
            },
            onError: (error) => {
                setFormError(error.message);
                toast.error(error.message);
            },
        }),
    );

    const removeMutation = useMutation(
        trpc.env.remove.mutationOptions({
            onSuccess: (_data, variables) => {
                queryClient.invalidateQueries({
                    queryKey: trpc.env.list.queryKey({ projectId }),
                });
                queryClient.invalidateQueries({
                    queryKey: trpc.backend.getStatus.queryKey({ projectId }),
                });
                toast.success(`Removed ${variables.key}`);
            },
            onError: (error) => {
                toast.error(error.message);
            },
            onSettled: () => {
                setDeletingKey(null);
            },
        }),
    );

    const configured = listQuery.data?.configured ?? false;
    const vars = listQuery.data?.vars ?? [];

    const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        setFormError(null);

        const normalizedKey = keyInput.trim().toUpperCase();
        if (!ENV_KEY_REGEX.test(normalizedKey)) {
            setFormError(
                "Key must start with A-Z and contain only A-Z, 0-9, and _ (max 64 characters).",
            );
            return;
        }
        if (isReservedEnvKey(normalizedKey)) {
            setFormError(`"${normalizedKey}" is a reserved environment variable name.`);
            return;
        }
        if (valueInput.length > 4096) {
            setFormError("Value must be at most 4096 characters.");
            return;
        }

        upsertMutation.mutate({
            projectId,
            key: normalizedKey,
            value: valueInput,
        });
    };

    const handleDelete = (key: string) => {
        setDeletingKey(key);
        removeMutation.mutate({ projectId, key });
    };

    return (
        <section
            aria-label="Project secrets"
            className="flex flex-col gap-4 bg-card text-foreground"
        >
            <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                    <span className="flex size-8 items-center justify-center rounded-full bg-muted text-foreground">
                        <KeyRoundIcon className="size-4" aria-hidden />
                    </span>
                    <div>
                        <h3 className="text-sm font-semibold tracking-tight text-foreground">
                            Environment variables
                        </h3>
                        <p className="text-xs text-muted-foreground">
                            Injected into <code className="font-mono">.env.local</code> inside your app sandbox.
                        </p>
                    </div>
                </div>
                {listQuery.data && (
                    <span className="rounded-full border border-border bg-muted/50 px-2.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground">
                        {vars.length} / 50
                    </span>
                )}
            </div>

            {listQuery.isLoading ? (
                <div className="flex flex-col gap-2" role="status" aria-label="Loading secrets">
                    <div className="h-10 w-full animate-pulse rounded-xl bg-muted" />
                    <div className="h-10 w-full animate-pulse rounded-xl bg-muted" />
                </div>
            ) : listQuery.isError ? (
                <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-xl border border-destructive/30 bg-destructive-soft px-3.5 py-3 text-xs text-destructive"
                >
                    <AlertCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                    <span>{listQuery.error.message}</span>
                </div>
            ) : (
                <>
                    {!configured && (
                        <div
                            role="status"
                            className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/50 px-3.5 py-3 text-xs text-muted-foreground"
                        >
                            <LockIcon className="mt-0.5 size-4 shrink-0 text-foreground" aria-hidden />
                            <div>
                                <p className="font-medium text-foreground">
                                    Secrets are not configured on this server
                                </p>
                                <p className="mt-0.5">
                                    Set <code className="font-mono">NOVA_ENV_ENCRYPTION_KEY</code> (32-byte base64) to store encrypted project secrets.
                                </p>
                            </div>
                        </div>
                    )}

                    <form onSubmit={handleSubmit} className="flex flex-col gap-3 rounded-2xl border border-border bg-muted/30 p-3.5">
                        <div className="grid gap-2.5 sm:grid-cols-[1fr_1.2fr_auto] sm:items-end">
                            <div className="flex flex-col gap-1.5">
                                <Label htmlFor={`secret-key-${projectId}`} className="text-xs font-medium text-foreground">
                                    Key
                                </Label>
                                <Input
                                    id={`secret-key-${projectId}`}
                                    value={keyInput}
                                    onChange={(e) => setKeyInput(e.target.value.toUpperCase())}
                                    placeholder="API_KEY"
                                    autoComplete="off"
                                    spellCheck={false}
                                    maxLength={64}
                                    disabled={!configured || upsertMutation.isPending}
                                    className="h-9 rounded-xl bg-card font-mono text-xs uppercase"
                                />
                            </div>

                            <div className="flex flex-col gap-1.5">
                                <Label htmlFor={`secret-value-${projectId}`} className="text-xs font-medium text-foreground">
                                    Value
                                </Label>
                                <Input
                                    id={`secret-value-${projectId}`}
                                    type="password"
                                    value={valueInput}
                                    onChange={(e) => setValueInput(e.target.value)}
                                    placeholder="••••••••"
                                    autoComplete="new-password"
                                    maxLength={4096}
                                    disabled={!configured || upsertMutation.isPending}
                                    className="h-9 rounded-xl bg-card font-mono text-xs"
                                />
                            </div>

                            <Button
                                type="submit"
                                disabled={!configured || upsertMutation.isPending || !keyInput.trim()}
                                className="h-9 rounded-full px-5 text-xs font-medium"
                            >
                                {upsertMutation.isPending ? (
                                    <>
                                        <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                                        Saving
                                    </>
                                ) : (
                                    "Save"
                                )}
                            </Button>
                        </div>

                        {formError && (
                            <p role="alert" className="text-xs text-destructive">
                                {formError}
                            </p>
                        )}

                        <p className="text-xs text-muted-foreground">
                            Values are encrypted and never shown again. Changes apply on the next build or preview restart.
                        </p>
                    </form>

                    <div className="flex flex-col gap-2">
                        {vars.length === 0 ? (
                            <div className="rounded-xl border border-dashed border-border px-4 py-5 text-center text-xs text-muted-foreground">
                                No secrets configured for this project yet.
                            </div>
                        ) : (
                            <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
                                {vars.map((item) => {
                                    const isDeleting =
                                        deletingKey === item.key && removeMutation.isPending;
                                    return (
                                        <li
                                            key={item.key}
                                            className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                                        >
                                            <div className="flex min-w-0 items-center gap-3">
                                                <span className="truncate font-mono text-xs font-semibold text-foreground">
                                                    {item.key}
                                                </span>
                                                <span
                                                    aria-label="Encrypted value hidden"
                                                    className="font-mono text-xs tracking-widest text-muted-foreground"
                                                >
                                                    ••••••
                                                </span>
                                            </div>

                                            <Button
                                                type="button"
                                                size="icon-sm"
                                                variant="ghost"
                                                disabled={isDeleting}
                                                onClick={() => handleDelete(item.key)}
                                                aria-label={`Delete ${item.key}`}
                                                className="size-8 shrink-0 rounded-full text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
                                            >
                                                {isDeleting ? (
                                                    <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                                                ) : (
                                                    <Trash2Icon className="size-3.5" aria-hidden />
                                                )}
                                            </Button>
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </div>
                </>
            )}
        </section>
    );
}
