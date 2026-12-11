"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import {
    CheckIcon,
    CopyIcon,
    LinkIcon,
    Loader2Icon,
    LogOutIcon,
    TrashIcon,
    UserPlusIcon,
    UsersIcon,
} from "lucide-react";
import { toast } from "sonner";
import { useTRPC } from "@/trpc/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";

export type ProjectRoleAccess = "OWNER" | "EDITOR" | "VIEWER";
type MemberRole = "EDITOR" | "VIEWER";

export interface ProjectTeamPanelProps {
    projectId: string;
    role: ProjectRoleAccess;
}

const ROLE_LABELS: Record<ProjectRoleAccess, string> = {
    OWNER: "Owner",
    EDITOR: "Editor",
    VIEWER: "Viewer",
};

function normalizeInviteUrl(rawUrl: string): string {
    if (typeof window === "undefined") return rawUrl;
    try {
        const parsed = new URL(rawUrl);
        return `${window.location.origin}${parsed.pathname}`;
    } catch {
        return rawUrl;
    }
}

export function ProjectTeamPanel({ projectId, role }: ProjectTeamPanelProps) {
    const trpc = useTRPC();
    const router = useRouter();
    const queryClient = useQueryClient();

    const [inviteEmail, setInviteEmail] = useState("");
    const [inviteRole, setInviteRole] = useState<MemberRole>("EDITOR");
    const [latestInvite, setLatestInvite] = useState<{ id: string; url: string } | null>(null);
    const [copiedKey, setCopiedKey] = useState<string | null>(null);

    const { data, isLoading, error } = useQuery(
        trpc.team.list.queryOptions({ projectId }),
    );

    const isOwner = role === "OWNER";

    const invalidateTeam = () => {
        queryClient.invalidateQueries({
            queryKey: trpc.team.list.queryKey({ projectId }),
        });
    };

    const inviteMutation = useMutation(
        trpc.team.invite.mutationOptions({
            onSuccess: (created) => {
                setInviteEmail("");
                setLatestInvite({ id: created.id, url: normalizeInviteUrl(created.url) });
                invalidateTeam();
                toast.success("Invite link created");
            },
            onError: (err) => toast.error(err.message),
        }),
    );

    const revokeInviteMutation = useMutation(
        trpc.team.revokeInvite.mutationOptions({
            onSuccess: (_res, variables) => {
                setLatestInvite((prev) =>
                    prev?.id === variables.inviteId ? null : prev,
                );
                invalidateTeam();
                toast.success("Invite revoked");
            },
            onError: (err) => toast.error(err.message),
        }),
    );

    const updateRoleMutation = useMutation(
        trpc.team.updateRole.mutationOptions({
            onSuccess: () => {
                invalidateTeam();
                toast.success("Role updated");
            },
            onError: (err) => toast.error(err.message),
        }),
    );

    const removeMemberMutation = useMutation(
        trpc.team.removeMember.mutationOptions({
            onSuccess: (_res, variables) => {
                const selfMember = data?.members.find(
                    (m) => m.userId === data.currentUserId,
                );
                if (selfMember && selfMember.id === variables.memberId) {
                    queryClient.invalidateQueries({
                        queryKey: trpc.projects.getMany.queryKey(),
                    });
                    toast.success("You left the project");
                    router.push("/");
                    return;
                }
                invalidateTeam();
                toast.success("Member removed");
            },
            onError: (err) => toast.error(err.message),
        }),
    );

    const handleCopy = async (key: string, text: string) => {
        try {
            await navigator.clipboard.writeText(text);
            setCopiedKey(key);
            setTimeout(() => {
                setCopiedKey((prev) => (prev === key ? null : prev));
            }, 2000);
        } catch {
            toast.error("Could not copy link");
        }
    };

    const handleInviteSubmit = (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const trimmed = inviteEmail.trim();
        if (!trimmed) return;
        inviteMutation.mutate({
            projectId,
            email: trimmed,
            role: inviteRole,
        });
    };

    const selfMember = data?.members.find((m) => m.userId === data.currentUserId);

    return (
        <div className="flex flex-col gap-5 rounded-2xl border border-border bg-card p-5 text-foreground">
            <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                    <UsersIcon className="size-4 text-muted-foreground" aria-hidden />
                    <h2 className="text-base font-semibold tracking-tight">Team</h2>
                </div>
                {!isOwner && selfMember && (
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={removeMemberMutation.isPending}
                        onClick={() =>
                            removeMemberMutation.mutate({
                                projectId,
                                memberId: selfMember.id,
                            })
                        }
                        className="h-8 gap-1.5 rounded-full px-3 text-xs font-medium"
                    >
                        {removeMemberMutation.isPending ? (
                            <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                        ) : (
                            <LogOutIcon className="size-3.5" aria-hidden />
                        )}
                        Leave project
                    </Button>
                )}
            </div>

            {isLoading ? (
                <div
                    role="status"
                    className="flex items-center gap-2 py-4 text-xs text-muted-foreground"
                >
                    <Loader2Icon className="size-4 animate-spin" aria-hidden />
                    Loading team…
                </div>
            ) : error ? (
                <p role="alert" className="text-xs text-destructive">
                    {error.message}
                </p>
            ) : data ? (
                <>
                    {/* Member list */}
                    <div className="flex flex-col gap-2">
                        <p className="text-xs font-medium text-muted-foreground">
                            Members ({1 + data.members.length})
                        </p>
                        <ul className="divide-y divide-border rounded-xl border border-border">
                            <li className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                                <div className="min-w-0 flex-1">
                                    <p className="truncate text-sm font-medium text-foreground">
                                        {data.owner.name || data.owner.email || "Project owner"}
                                        {data.owner.userId === data.currentUserId && (
                                            <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                                                (you)
                                            </span>
                                        )}
                                    </p>
                                    {data.owner.email && (
                                        <p className="truncate text-xs text-muted-foreground">
                                            {data.owner.email}
                                        </p>
                                    )}
                                </div>
                                <Badge variant="secondary" className="shrink-0 rounded-full">
                                    {ROLE_LABELS.OWNER}
                                </Badge>
                            </li>

                            {data.members.map((member) => {
                                const isSelf = member.userId === data.currentUserId;
                                const displayName =
                                    member.name || member.email || member.userId;

                                return (
                                    <li
                                        key={member.id}
                                        className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                                    >
                                        <div className="min-w-0 flex-1">
                                            <p className="truncate text-sm font-medium text-foreground">
                                                {displayName}
                                                {isSelf && (
                                                    <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                                                        (you)
                                                    </span>
                                                )}
                                            </p>
                                            {member.email && member.name && (
                                                <p className="truncate text-xs text-muted-foreground">
                                                    {member.email}
                                                </p>
                                            )}
                                        </div>

                                        {isOwner ? (
                                            <div className="flex shrink-0 items-center gap-2">
                                                <Select
                                                    value={member.role}
                                                    disabled={updateRoleMutation.isPending}
                                                    onValueChange={(nextRole) =>
                                                        updateRoleMutation.mutate({
                                                            projectId,
                                                            memberId: member.id,
                                                            role: nextRole as MemberRole,
                                                        })
                                                    }
                                                >
                                                    <SelectTrigger
                                                        size="sm"
                                                        aria-label={`Role for ${displayName}`}
                                                        className="h-8 rounded-full text-xs"
                                                    >
                                                        <SelectValue />
                                                    </SelectTrigger>
                                                    <SelectContent>
                                                        <SelectItem value="EDITOR">Editor</SelectItem>
                                                        <SelectItem value="VIEWER">Viewer</SelectItem>
                                                    </SelectContent>
                                                </Select>

                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    size="icon"
                                                    aria-label={`Remove ${displayName}`}
                                                    disabled={removeMemberMutation.isPending}
                                                    onClick={() =>
                                                        removeMemberMutation.mutate({
                                                            projectId,
                                                            memberId: member.id,
                                                        })
                                                    }
                                                    className="size-8 rounded-full text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
                                                >
                                                    <TrashIcon className="size-3.5" aria-hidden />
                                                </Button>
                                            </div>
                                        ) : (
                                            <Badge variant="outline" className="shrink-0 rounded-full">
                                                {ROLE_LABELS[member.role]}
                                            </Badge>
                                        )}
                                    </li>
                                );
                            })}
                        </ul>
                    </div>

                    {/* Invite form (OWNER only) */}
                    {isOwner && (
                        <form onSubmit={handleInviteSubmit} className="flex flex-col gap-3 border-t border-border pt-4">
                            <Label htmlFor={`invite-email-${projectId}`} className="text-xs font-medium text-muted-foreground">
                                Invite teammate
                            </Label>
                            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                                <Input
                                    id={`invite-email-${projectId}`}
                                    type="email"
                                    required
                                    value={inviteEmail}
                                    onChange={(e) => setInviteEmail(e.target.value)}
                                    placeholder="teammate@company.com"
                                    disabled={inviteMutation.isPending}
                                    className="h-9 flex-1 rounded-full px-3.5 text-sm"
                                />
                                <Select
                                    value={inviteRole}
                                    disabled={inviteMutation.isPending}
                                    onValueChange={(value) => setInviteRole(value as MemberRole)}
                                >
                                    <SelectTrigger
                                        aria-label="Invite role"
                                        className="h-9 w-full rounded-full text-xs sm:w-28"
                                    >
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="EDITOR">Editor</SelectItem>
                                        <SelectItem value="VIEWER">Viewer</SelectItem>
                                    </SelectContent>
                                </Select>
                                <Button
                                    type="submit"
                                    disabled={inviteMutation.isPending || !inviteEmail.trim()}
                                    className="h-9 shrink-0 gap-1.5 rounded-full px-4 text-xs font-medium"
                                >
                                    {inviteMutation.isPending ? (
                                        <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                                    ) : (
                                        <UserPlusIcon className="size-3.5" aria-hidden />
                                    )}
                                    Invite
                                </Button>
                            </div>

                            {latestInvite && (
                                <div className="flex flex-col gap-1.5 rounded-xl border border-border bg-muted/40 p-3">
                                    <p className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                                        <LinkIcon className="size-3.5 text-muted-foreground" aria-hidden />
                                        Share this invite link
                                    </p>
                                    <div className="flex items-center gap-2">
                                        <Input
                                            readOnly
                                            value={latestInvite.url}
                                            aria-label="Invite link"
                                            className="h-8 rounded-full bg-card font-mono text-xs"
                                        />
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            onClick={() => handleCopy("latest", latestInvite.url)}
                                            className="h-8 shrink-0 gap-1.5 rounded-full px-3 text-xs"
                                        >
                                            {copiedKey === "latest" ? (
                                                <>
                                                    <CheckIcon className="size-3.5" aria-hidden />
                                                    Copied
                                                </>
                                            ) : (
                                                <>
                                                    <CopyIcon className="size-3.5" aria-hidden />
                                                    Copy
                                                </>
                                            )}
                                        </Button>
                                    </div>
                                </div>
                            )}
                        </form>
                    )}

                    {/* Pending invites list (OWNER only) */}
                    {isOwner && data.invites.length > 0 && (
                        <div className="flex flex-col gap-2 border-t border-border pt-4">
                            <p className="text-xs font-medium text-muted-foreground">
                                Pending invites ({data.invites.length})
                            </p>
                            <ul className="divide-y divide-border rounded-xl border border-border">
                                {data.invites.map((invite) => (
                                    <li
                                        key={invite.id}
                                        className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                                    >
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-2">
                                                <p className="truncate text-sm font-medium text-foreground">
                                                    {invite.email}
                                                </p>
                                                <Badge variant="outline" className="shrink-0 rounded-full text-[11px]">
                                                    {ROLE_LABELS[invite.role]}
                                                </Badge>
                                            </div>
                                            <p className="text-xs text-muted-foreground">
                                                Expires{" "}
                                                {formatDistanceToNow(new Date(invite.expiresAt), {
                                                    addSuffix: true,
                                                })}
                                            </p>
                                        </div>
                                        <div className="flex shrink-0 items-center gap-1.5">
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                onClick={() => handleCopy(invite.id, normalizeInviteUrl(invite.url))}
                                                className="h-8 gap-1.5 rounded-full px-3 text-xs"
                                            >
                                                {copiedKey === invite.id ? (
                                                    <>
                                                        <CheckIcon className="size-3" aria-hidden />
                                                        Copied
                                                    </>
                                                ) : (
                                                    <>
                                                        <CopyIcon className="size-3" aria-hidden />
                                                        Copy link
                                                    </>
                                                )}
                                            </Button>
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="ghost"
                                                disabled={revokeInviteMutation.isPending}
                                                onClick={() =>
                                                    revokeInviteMutation.mutate({ inviteId: invite.id })
                                                }
                                                className="h-8 rounded-full px-3 text-xs text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
                                            >
                                                Revoke
                                            </Button>
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                </>
            ) : null}
        </div>
    );
}
