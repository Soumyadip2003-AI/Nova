"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Loader2Icon, UsersIcon } from "lucide-react";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { UserControl } from "@/components/user-control";
import { useTRPC } from "@/trpc/client";

interface AcceptInviteClientProps {
    token: string;
    projectId: string | null;
    projectName: string | null;
    role: "EDITOR" | "VIEWER" | null;
    status: "valid" | "not_found" | "expired" | "accepted" | "already_owner";
}

const ROLE_LABEL: Record<"EDITOR" | "VIEWER", string> = {
    EDITOR: "Editor",
    VIEWER: "Viewer",
};

const STATUS_MESSAGES: Record<Exclude<AcceptInviteClientProps["status"], "valid">, string> = {
    not_found: "This invite link is invalid or has been revoked.",
    expired: "This invite link has expired. Ask the project owner for a new link.",
    accepted: "This invite link has already been used.",
    already_owner: "You already own this project.",
};

export function AcceptInviteClient({
    token,
    projectId,
    projectName,
    role,
    status,
}: AcceptInviteClientProps) {
    const router = useRouter();
    const trpc = useTRPC();
    const [error, setError] = useState<string | null>(null);

    const acceptMutation = useMutation(
        trpc.team.acceptInvite.mutationOptions({
            onSuccess: ({ projectId }) => {
                router.push(`/projects/${projectId}`);
            },
            onError: (err) => {
                setError(err.message);
            },
        }),
    );

    const handleAccept = () => {
        setError(null);
        acceptMutation.mutate({ token });
    };

    return (
        <div className="flex min-h-dvh flex-col bg-muted text-foreground">
            <header className="flex h-[58px] shrink-0 items-center justify-between border-b border-border bg-card px-4 sm:px-6">
                <Link
                    href="/"
                    className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                    <Logo size={24} showText />
                </Link>
                <UserControl />
            </header>

            <main className="flex flex-1 items-center justify-center p-4">
                <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-float">
                    <div className="flex flex-col items-center text-center">
                        <span className="mb-4 flex size-11 items-center justify-center rounded-full bg-muted text-foreground">
                            <UsersIcon className="size-5" aria-hidden />
                        </span>

                        <h1 className="text-xl font-bold tracking-tight text-foreground">
                            {projectName ? `Join ${projectName}` : "Accept project invite"}
                        </h1>

                        {role && (
                            <div className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
                                <span>Invited as</span>
                                <Badge variant="secondary" className="rounded-full">
                                    {ROLE_LABEL[role]}
                                </Badge>
                            </div>
                        )}

                        <p className="mt-3 text-sm text-muted-foreground">
                            {role === "VIEWER"
                                ? "You will be able to view the chat, preview, and source code."
                                : role === "EDITOR"
                                  ? "You will be able to chat, edit files, and build versions."
                                  : "Accept this invitation to open the shared workspace."}
                        </p>
                    </div>

                    {status !== "valid" && (
                        <p
                            role="alert"
                            className="mt-4 rounded-xl border border-border bg-muted px-3.5 py-2.5 text-center text-sm text-muted-foreground"
                        >
                            {STATUS_MESSAGES[status]}
                        </p>
                    )}

                    {error && (
                        <p
                            role="alert"
                            className="mt-4 rounded-xl border border-destructive/30 bg-destructive-soft px-3.5 py-2.5 text-center text-sm text-destructive"
                        >
                            {error}
                        </p>
                    )}

                    <div className="mt-6 flex flex-col gap-2.5">
                        {status === "valid" ? (
                            <Button
                                type="button"
                                onClick={handleAccept}
                                disabled={acceptMutation.isPending}
                                className="h-10 w-full rounded-full text-sm font-medium"
                            >
                                {acceptMutation.isPending ? (
                                    <>
                                        <Loader2Icon className="size-4 animate-spin" aria-hidden />
                                        Accepting invite…
                                    </>
                                ) : (
                                    "Accept invite"
                                )}
                            </Button>
                        ) : status === "already_owner" && projectId ? (
                            <Button type="button" asChild className="h-10 w-full rounded-full text-sm font-medium">
                                <Link href={`/projects/${projectId}`}>Open project</Link>
                            </Button>
                        ) : null}

                        <Button
                            type="button"
                            variant="ghost"
                            asChild
                            className="h-9 w-full rounded-full text-sm text-muted-foreground"
                        >
                            <Link href="/">Back to projects</Link>
                        </Button>
                    </div>
                </div>
            </main>
        </div>
    );
}
