"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
    AlertCircleIcon,
    CheckCircle2Icon,
    DatabaseIcon,
    KeyRoundIcon,
    Loader2Icon,
    LockIcon,
    ShieldCheckIcon,
    UnlinkIcon,
} from "lucide-react";
import { toast } from "sonner";
import {
    type BackendModeValue,
    validatePostgresUrl,
    validateSupabaseUrl,
} from "@/lib/backend-blueprints";
import { useTRPC } from "@/trpc/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

export interface ProjectBackendPanelProps {
    projectId: string;
}

const BACKEND_LABELS: Record<BackendModeValue, string> = {
    SQLITE: "Local SQLite",
    NEON_POSTGRES: "Managed Neon Postgres",
    SUPABASE: "Supabase",
};

export function ProjectBackendPanel({ projectId }: ProjectBackendPanelProps) {
    const trpc = useTRPC();
    const queryClient = useQueryClient();

    const [supabaseUrl, setSupabaseUrl] = useState("");
    const [anonKey, setAnonKey] = useState("");
    const [serviceRoleKey, setServiceRoleKey] = useState("");
    const [databaseUrl, setDatabaseUrl] = useState("");
    const [supabaseError, setSupabaseError] = useState<string | null>(null);
    const [deleteNeonProject, setDeleteNeonProject] = useState(false);

    const statusQuery = useQuery(trpc.backend.getStatus.queryOptions({ projectId }));

    const invalidateAll = () => {
        void queryClient.invalidateQueries({
            queryKey: trpc.backend.getStatus.queryKey({ projectId }),
        });
        void queryClient.invalidateQueries({
            queryKey: trpc.env.list.queryKey({ projectId }),
        });
        void queryClient.invalidateQueries(
            trpc.projects.getOne.queryOptions({ id: projectId }),
        );
    };

    const setAuthMutation = useMutation(
        trpc.backend.setAuthEnabled.mutationOptions({
            onSuccess: (res) => {
                invalidateAll();
                toast.success(
                    res.authEnabled
                        ? "Built-in authentication enabled"
                        : "Built-in authentication disabled",
                );
            },
            onError: (error) => {
                toast.error(error.message);
            },
        }),
    );

    const provisionNeonMutation = useMutation(
        trpc.backend.provisionNeon.mutationOptions({
            onSuccess: () => {
                setDeleteNeonProject(false);
                invalidateAll();
                toast.success("Managed Neon Postgres provisioned");
            },
            onError: (error) => {
                toast.error(error.message);
            },
        }),
    );

    const connectSupabaseMutation = useMutation(
        trpc.backend.connectSupabase.mutationOptions({
            onSuccess: () => {
                setSupabaseUrl("");
                setAnonKey("");
                setServiceRoleKey("");
                setDatabaseUrl("");
                setSupabaseError(null);
                invalidateAll();
                toast.success("Connected to Supabase");
            },
            onError: (error) => {
                setSupabaseError(error.message);
                toast.error(error.message);
            },
        }),
    );

    const disconnectMutation = useMutation(
        trpc.backend.disconnect.mutationOptions({
            onSuccess: () => {
                setDeleteNeonProject(false);
                invalidateAll();
                toast.success("Disconnected backend and reverted to Local SQLite");
            },
            onError: (error) => {
                toast.error(error.message);
            },
        }),
    );

    const isPending =
        setAuthMutation.isPending ||
        provisionNeonMutation.isPending ||
        connectSupabaseMutation.isPending ||
        disconnectMutation.isPending;

    const handleConnectSupabase = (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        setSupabaseError(null);

        const urlCheck = validateSupabaseUrl(supabaseUrl);
        if (!urlCheck.ok) {
            setSupabaseError(urlCheck.error);
            return;
        }

        const trimmedAnon = anonKey.trim();
        if (!trimmedAnon) {
            setSupabaseError("Supabase Anon Key is required.");
            return;
        }

        const trimmedServiceRole = serviceRoleKey.trim();
        const trimmedDbUrl = databaseUrl.trim();
        if (trimmedDbUrl) {
            const pgCheck = validatePostgresUrl(trimmedDbUrl);
            if (!pgCheck.ok) {
                setSupabaseError(pgCheck.error);
                return;
            }
        }

        connectSupabaseMutation.mutate({
            projectId,
            supabaseUrl: urlCheck.url,
            anonKey: trimmedAnon,
            ...(trimmedServiceRole ? { serviceRoleKey: trimmedServiceRole } : {}),
            ...(trimmedDbUrl ? { databaseUrl: trimmedDbUrl } : {}),
        });
    };

    const status = statusQuery.data;

    return (
        <section
            aria-label="Managed backend"
            className="flex flex-col gap-4 bg-card text-foreground"
        >
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                    <span className="flex size-8 items-center justify-center rounded-full bg-muted text-foreground">
                        <DatabaseIcon className="size-4" aria-hidden />
                    </span>
                    <div>
                        <h3 className="text-sm font-semibold tracking-tight text-foreground">
                            Managed backend
                        </h3>
                        <p className="text-xs text-muted-foreground">
                            Database and auth blueprint injected into builds and sandboxes.
                        </p>
                    </div>
                </div>

                {status && (
                    <Badge
                        variant={status.backendMode === "SQLITE" ? "outline" : "secondary"}
                        className={
                            status.backendMode === "SQLITE"
                                ? "rounded-full border-border bg-muted/50 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground"
                                : "rounded-full border border-success/30 bg-success-soft px-2.5 py-0.5 text-[11px] font-medium text-success-strong"
                        }
                    >
                        {BACKEND_LABELS[status.backendMode]}
                    </Badge>
                )}
            </div>

            {statusQuery.isLoading ? (
                <div className="flex flex-col gap-2" role="status" aria-label="Loading backend settings">
                    <div className="h-14 w-full animate-pulse rounded-2xl bg-muted" />
                    <div className="h-24 w-full animate-pulse rounded-2xl bg-muted" />
                </div>
            ) : statusQuery.isError ? (
                <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-xl border border-destructive/30 bg-destructive-soft px-3.5 py-3 text-xs text-destructive"
                >
                    <AlertCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                    <span>{statusQuery.error.message}</span>
                </div>
            ) : status ? (
                <>
                    {!status.encryptionConfigured && (
                        <div
                            role="status"
                            className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/50 px-3.5 py-3 text-xs text-muted-foreground"
                        >
                            <LockIcon className="mt-0.5 size-4 shrink-0 text-foreground" aria-hidden />
                            <div>
                                <p className="font-medium text-foreground">
                                    Backend secret encryption is not configured
                                </p>
                                <p className="mt-0.5">
                                    Set <code className="font-mono">NOVA_ENV_ENCRYPTION_KEY</code> (32-byte base64) on the server to store database credentials and <code className="font-mono">AUTH_SECRET</code>.
                                </p>
                            </div>
                        </div>
                    )}

                    {/* Configured secret key badges */}
                    {status.configuredKeys.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-border bg-muted/30 px-3 py-2.5">
                            <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                                <KeyRoundIcon className="size-3" aria-hidden />
                                Configured keys:
                            </span>
                            {status.configuredKeys.map((key) => (
                                <span
                                    key={key}
                                    className="rounded-full border border-border bg-card px-2.5 py-0.5 font-mono text-[11px] font-medium text-foreground"
                                >
                                    {key}
                                </span>
                            ))}
                        </div>
                    )}

                    {/* Built-in Authentication Toggle */}
                    <div className="flex items-center justify-between gap-4 rounded-2xl border border-border bg-muted/30 p-3.5">
                        <div className="flex min-w-0 items-start gap-2.5">
                            <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-card text-foreground shadow-xs">
                                <ShieldCheckIcon className="size-3.5" aria-hidden />
                            </span>
                            <div className="min-w-0">
                                <Label
                                    htmlFor={`auth-enabled-${projectId}`}
                                    className="cursor-pointer text-xs font-semibold text-foreground"
                                >
                                    Built-in authentication
                                </Label>
                                <p className="mt-0.5 text-xs text-muted-foreground">
                                    Generates <code className="font-mono">/login</code>,{" "}
                                    <code className="font-mono">/signup</code>, and session routes using{" "}
                                    {status.backendMode === "SUPABASE"
                                        ? "Supabase Auth"
                                        : status.backendMode === "NEON_POSTGRES"
                                          ? "Postgres + AUTH_SECRET"
                                          : "SQLite + AUTH_SECRET"}
                                    .
                                </p>
                            </div>
                        </div>

                        <Switch
                            id={`auth-enabled-${projectId}`}
                            checked={status.authEnabled}
                            disabled={
                                isPending ||
                                (!status.authEnabled &&
                                    status.backendMode !== "SUPABASE" &&
                                    !status.encryptionConfigured)
                            }
                            onCheckedChange={(enabled) =>
                                setAuthMutation.mutate({ projectId, enabled })
                            }
                        />
                    </div>

                    {status.backendMode !== "SQLITE" ? (
                        /* Connected external database summary */
                        <div className="flex flex-col gap-3.5 rounded-2xl border border-border bg-card p-4">
                            <div className="flex items-start justify-between gap-3">
                                <div className="flex items-start gap-2.5">
                                    <CheckCircle2Icon
                                        className="mt-0.5 size-4 shrink-0 text-success"
                                        aria-hidden
                                    />
                                    <div>
                                        <p className="text-sm font-semibold text-foreground">
                                            {BACKEND_LABELS[status.backendMode]} connected
                                        </p>
                                        {status.managedDbRef && (
                                            <p className="mt-0.5 text-xs text-muted-foreground">
                                                Reference:{" "}
                                                <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                                                    {status.managedDbRef}
                                                </code>
                                            </p>
                                        )}
                                        <p className="mt-1.5 text-xs text-muted-foreground">
                                            Send a prompt or rebuild to apply this backend in your app. Existing secrets are also visible in the Secrets tab.
                                        </p>
                                    </div>
                                </div>
                            </div>

                            {status.backendMode === "NEON_POSTGRES" && (
                                <div className="flex items-center gap-2 rounded-xl border border-border bg-muted/30 px-3 py-2">
                                    <Checkbox
                                        id={`delete-neon-${projectId}`}
                                        checked={deleteNeonProject}
                                        disabled={isPending}
                                        onCheckedChange={(checked) =>
                                            setDeleteNeonProject(checked === true)
                                        }
                                    />
                                    <Label
                                        htmlFor={`delete-neon-${projectId}`}
                                        className="cursor-pointer text-xs font-normal text-foreground"
                                    >
                                        Also delete the Neon database
                                    </Label>
                                </div>
                            )}

                            <div className="flex justify-end">
                                <Button
                                    type="button"
                                    variant="outline"
                                    disabled={isPending}
                                    onClick={() =>
                                        disconnectMutation.mutate({
                                            projectId,
                                            deleteNeonProject:
                                                status.backendMode === "NEON_POSTGRES"
                                                    ? deleteNeonProject
                                                    : undefined,
                                        })
                                    }
                                    className="h-9 rounded-full border-border px-4 text-xs font-medium text-foreground hover:bg-destructive-soft hover:text-destructive"
                                >
                                    {disconnectMutation.isPending ? (
                                        <>
                                            <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                                            Disconnecting
                                        </>
                                    ) : (
                                        <>
                                            <UnlinkIcon className="size-3.5" aria-hidden />
                                            Disconnect &amp; revert to SQLite
                                        </>
                                    )}
                                </Button>
                            </div>
                        </div>
                    ) : (
                        <div className="flex flex-col gap-3">
                            {/* Option 1 — Managed Neon Postgres (1-click) */}
                            <div className="flex flex-col gap-3 rounded-2xl border border-border bg-muted/30 p-4">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div>
                                        <h4 className="text-xs font-semibold text-foreground">
                                            Managed Neon Postgres
                                        </h4>
                                        <p className="mt-0.5 text-xs text-muted-foreground">
                                            1-click isolated serverless PostgreSQL provisioned for this project.
                                        </p>
                                    </div>
                                    <Button
                                        type="button"
                                        disabled={
                                            !status.neonProvisioningAvailable ||
                                            !status.encryptionConfigured ||
                                            isPending
                                        }
                                        onClick={() => provisionNeonMutation.mutate({ projectId })}
                                        className="h-9 rounded-full px-4 text-xs font-medium"
                                    >
                                        {provisionNeonMutation.isPending ? (
                                            <>
                                                <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                                                Provisioning
                                            </>
                                        ) : (
                                            "Provision Neon Postgres"
                                        )}
                                    </Button>
                                </div>

                                {!status.neonProvisioningAvailable && (
                                    <p className="rounded-xl border border-border bg-card px-3 py-2 text-xs text-muted-foreground">
                                        Add <code className="font-mono text-foreground">NEON_API_KEY</code> in your Vercel environment variables to enable 1-click Neon Postgres provisioning.
                                    </p>
                                )}
                            </div>

                            {/* Option 2 — Connect Supabase */}
                            <form
                                onSubmit={handleConnectSupabase}
                                className="flex flex-col gap-3 rounded-2xl border border-border bg-muted/30 p-4"
                            >
                                <div>
                                    <h4 className="text-xs font-semibold text-foreground">
                                        Connect Supabase
                                    </h4>
                                    <p className="mt-0.5 text-xs text-muted-foreground">
                                        Link an existing Supabase project for Postgres, RLS policies, and Auth.
                                    </p>
                                </div>

                                <div className="grid gap-2.5">
                                    <div className="flex flex-col gap-1.5">
                                        <Label
                                            htmlFor={`supabase-url-${projectId}`}
                                            className="text-xs font-medium text-foreground"
                                        >
                                            Project URL
                                        </Label>
                                        <Input
                                            id={`supabase-url-${projectId}`}
                                            type="url"
                                            value={supabaseUrl}
                                            onChange={(e) => setSupabaseUrl(e.target.value)}
                                            placeholder="https://abcdefgh1234.supabase.co"
                                            autoComplete="off"
                                            spellCheck={false}
                                            disabled={!status.encryptionConfigured || isPending}
                                            className="h-9 rounded-xl bg-card font-mono text-xs"
                                        />
                                    </div>

                                    <div className="flex flex-col gap-1.5">
                                        <Label
                                            htmlFor={`supabase-anon-${projectId}`}
                                            className="text-xs font-medium text-foreground"
                                        >
                                            Anon key
                                        </Label>
                                        <Input
                                            id={`supabase-anon-${projectId}`}
                                            type="password"
                                            value={anonKey}
                                            onChange={(e) => setAnonKey(e.target.value)}
                                            placeholder="eyJhbGciOi..."
                                            autoComplete="new-password"
                                            disabled={!status.encryptionConfigured || isPending}
                                            className="h-9 rounded-xl bg-card font-mono text-xs"
                                        />
                                    </div>

                                    <div className="grid gap-2.5 sm:grid-cols-2">
                                        <div className="flex flex-col gap-1.5">
                                            <Label
                                                htmlFor={`supabase-service-${projectId}`}
                                                className="text-xs font-medium text-foreground"
                                            >
                                                Service role key{" "}
                                                <span className="font-normal text-muted-foreground">
                                                    (optional)
                                                </span>
                                            </Label>
                                            <Input
                                                id={`supabase-service-${projectId}`}
                                                type="password"
                                                value={serviceRoleKey}
                                                onChange={(e) => setServiceRoleKey(e.target.value)}
                                                placeholder="Server-only key"
                                                autoComplete="new-password"
                                                disabled={!status.encryptionConfigured || isPending}
                                                className="h-9 rounded-xl bg-card font-mono text-xs"
                                            />
                                        </div>

                                        <div className="flex flex-col gap-1.5">
                                            <Label
                                                htmlFor={`supabase-db-${projectId}`}
                                                className="text-xs font-medium text-foreground"
                                            >
                                                Postgres DATABASE_URL{" "}
                                                <span className="font-normal text-muted-foreground">
                                                    (optional)
                                                </span>
                                            </Label>
                                            <Input
                                                id={`supabase-db-${projectId}`}
                                                type="password"
                                                value={databaseUrl}
                                                onChange={(e) => setDatabaseUrl(e.target.value)}
                                                placeholder="postgresql://..."
                                                autoComplete="new-password"
                                                disabled={!status.encryptionConfigured || isPending}
                                                className="h-9 rounded-xl bg-card font-mono text-xs"
                                            />
                                        </div>
                                    </div>
                                </div>

                                {supabaseError && (
                                    <p role="alert" className="text-xs text-destructive">
                                        {supabaseError}
                                    </p>
                                )}

                                <div className="flex items-center justify-between gap-3 pt-0.5">
                                    <p className="text-[11px] text-muted-foreground">
                                        Keys are encrypted at rest and never shown again.
                                    </p>
                                    <Button
                                        type="submit"
                                        disabled={
                                            !status.encryptionConfigured ||
                                            isPending ||
                                            !supabaseUrl.trim() ||
                                            !anonKey.trim()
                                        }
                                        className="h-9 shrink-0 rounded-full px-5 text-xs font-medium"
                                    >
                                        {connectSupabaseMutation.isPending ? (
                                            <>
                                                <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                                                Connecting
                                            </>
                                        ) : (
                                            "Connect Supabase"
                                        )}
                                    </Button>
                                </div>
                            </form>
                        </div>
                    )}
                </>
            ) : null}
        </section>
    );
}
