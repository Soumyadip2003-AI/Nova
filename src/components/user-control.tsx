"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useCurrentTheme } from "@/hooks/use-current-theme";
import { UserButton } from "@clerk/nextjs";
import { dark } from "@clerk/themes";
import { cn } from "@/lib/utils";
import { useTRPC } from "@/trpc/client";

interface Props {
    showName?: boolean;
    /** White name, for use on the nova gradient. */
    inverted?: boolean;
}

/**
 * The user's plan and what is left of it, next to their avatar. Built like the
 * model picker beside it in the workspace header (same height, radius and muted
 * fill) so it reads as part of the toolbar, not a sticker. Links to pricing.
 * Hidden on phones: the credit lines under the prompt boxes name the plan
 * there, and the workspace header has no room beside the model picker.
 */
function PlanBadge({ inverted }: { inverted?: boolean }) {
    const trpc = useTRPC();
    // Same cached query as the credit counters; no polling of its own.
    const { data: usage } = useQuery(trpc.usage.status.queryOptions());
    if (!usage) return null;
    const isPro = usage.plan === "PRO";
    const left = usage.remainingPoints;
    const credits = left === 0 ? "No credits" : `${left} credit${left === 1 ? "" : "s"}`;
    const label = `${isPro ? "Pro" : "Free"} plan, ${credits.toLowerCase()} left. ${isPro ? "See plans" : "See what Pro adds"}.`;
    return (
        <Link
            href="/pricing"
            aria-label={label}
            title={label}
            className={cn(
                "hidden h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-3 text-[13px] outline-none transition-colors sm:inline-flex",
                "focus-visible:ring-2",
                inverted
                    ? "bg-white/15 text-white hover:bg-white/25 focus-visible:ring-white"
                    : "bg-muted text-foreground hover:bg-border focus-visible:ring-ring",
            )}
        >
            <span className="font-bold">{isPro ? "Pro" : "Free"}</span>
            <span aria-hidden className={cn("h-3.5 w-px", inverted ? "bg-white/40" : "bg-border")} />
            <span className={cn("font-medium tabular-nums", left === 0 && !inverted && "text-destructive")}>
                {credits}
            </span>
        </Link>
    );
}

export const UserControl = ({ showName, inverted }: Props) => {
    const currentTheme = useCurrentTheme();
    return (
        <div className="flex items-center gap-2">
            <PlanBadge inverted={inverted} />
            <UserButton
                showName={showName}
                appearance={{
                    elements: {
                        userButtonBox: cn("rounded-full! font-sans! font-medium!", inverted ? "text-white!" : "text-foreground!"),
                        userButtonAvatarBox: "size-8! ring-2! ring-white/70!",
                        userButtonTrigger: "rounded-full! focus-visible:ring-2! focus-visible:ring-ring!",
                    },
                    baseTheme: currentTheme === "dark" ? dark : undefined,
                }}
            />
        </div>
    );
};
