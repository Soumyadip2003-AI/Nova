"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { SparklesIcon } from "lucide-react";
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

// Phones: hidden; the credit lines under the prompt boxes name the plan there,
// and the project header has no room beside the model picker.
const pill = "hidden h-7 sm:inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-xs font-bold";

/** Which plan the user is on, next to their avatar on every page. Free links to pricing. */
function PlanBadge({ inverted }: { inverted?: boolean }) {
    const trpc = useTRPC();
    // Same cached query as the credit counters; no polling of its own.
    const { data: usage } = useQuery(trpc.usage.status.queryOptions());
    if (!usage) return null;
    if (usage.plan === "PRO") {
        return (
            <span
                className={cn(pill, inverted ? "bg-white/20 text-white" : "bg-accent text-accent-foreground")}
                title="You are on the Pro plan"
            >
                <SparklesIcon className="size-3.5" aria-hidden />
                Pro plan
            </span>
        );
    }
    return (
        <Link
            href="/pricing"
            title="You are on the Free plan. See what Pro adds."
            className={cn(
                pill,
                "border outline-none focus-visible:ring-2 focus-visible:ring-ring",
                inverted ? "border-white/60 text-white hover:bg-white/15" : "border-border text-foreground hover:bg-muted",
            )}
        >
            Free plan
            <span className="sr-only">, see Pro</span>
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
