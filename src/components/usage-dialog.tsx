"use client";

import Link from "next/link";
import { format } from "date-fns";
import { useMemo } from "react";
import { AlertCircleIcon, GaugeIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

export interface UsageSnapshot {
  remainingPoints: number;
  msBeforeNext: number;
  plan: "FREE" | "PRO";
  totalCredits?: number;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  usage?: UsageSnapshot | null;
}

const CREDIT_RULES = [
  { label: "App build or follow-up change", cost: "1 credit" },
  { label: "Inline code edits & preview restarts", cost: "Free" },
  { label: "Failed builds", cost: "Auto-refunded" },
] as const;

export function UsageDialog({ open, onOpenChange, usage }: Props) {
  const isPro = usage?.plan === "PRO";
  const total = usage?.totalCredits ?? (isPro ? 100 : 5);
  const remaining = Math.max(0, usage?.remainingPoints ?? 0);
  const used = Math.max(0, total - remaining);
  const usedPercent = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0;
  const isOut = remaining <= 0;
  const isLow = !isOut && usedPercent >= 80;

  const resetsOn = useMemo(() => {
    if (!usage?.msBeforeNext) return null;
    return format(new Date(Date.now() + usage.msBeforeNext), "d MMM");
  }, [usage?.msBeforeNext]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-2xl border border-border sm:max-w-md">
        <DialogHeader>
          <div className="flex items-center justify-between gap-2 pr-6">
            <DialogTitle className="flex items-center gap-2 text-lg font-bold tracking-[-0.02em]">
              <GaugeIcon className="size-4 text-muted-foreground" aria-hidden="true" />
              Usage
            </DialogTitle>
            <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold text-foreground">
              {isPro ? "Pro plan" : "Free plan"}
            </span>
          </div>
          <DialogDescription className="text-xs text-muted-foreground">
            {resetsOn
              ? `Your monthly build allowance resets on ${resetsOn}.`
              : "Your monthly build allowance and credit breakdown."}
          </DialogDescription>
        </DialogHeader>

        {usage ? (
          <div className="mt-1 space-y-4">
            <div className="rounded-xl border border-border bg-muted/40 p-4">
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-2xl font-bold tracking-tight tabular-nums text-foreground">
                  {usedPercent}%{" "}
                  <span className="text-sm font-medium text-muted-foreground">used</span>
                </p>
                <p className="text-xs font-medium tabular-nums text-muted-foreground">
                  <span className="font-semibold text-foreground">{remaining}</span> of {total} credits left
                </p>
              </div>

              <div
                role="progressbar"
                aria-label="Monthly usage"
                aria-valuenow={usedPercent}
                aria-valuemin={0}
                aria-valuemax={100}
                className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-muted"
              >
                <div
                  className={cn(
                    "h-full rounded-full transition-[width] duration-300",
                    isOut
                      ? "bg-destructive"
                      : isLow
                        ? "bg-[var(--nova-orange)]"
                        : "bg-primary",
                  )}
                  style={{ width: `${usedPercent}%` }}
                />
              </div>

              {isOut && (
                <p className="mt-3 flex items-center gap-1.5 text-xs font-medium text-destructive">
                  <AlertCircleIcon className="size-3.5 shrink-0" aria-hidden="true" />
                  Out of credits until {resetsOn ?? "next cycle"}.
                </p>
              )}
            </div>

            <div className="space-y-1.5 rounded-xl border border-border p-3.5">
              <p className="text-xs font-semibold text-foreground">How credits work</p>
              <dl className="divide-y divide-border text-xs">
                {CREDIT_RULES.map((rule) => (
                  <div key={rule.label} className="flex items-center justify-between gap-3 py-2 last:pb-0">
                    <dt className="text-muted-foreground">{rule.label}</dt>
                    <dd className="shrink-0 font-medium text-foreground">{rule.cost}</dd>
                  </div>
                ))}
              </dl>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <Button asChild variant={isPro ? "outline" : "default"} className="h-9 rounded-full px-4 text-xs font-semibold">
                <Link href="/pricing" onClick={() => onOpenChange(false)}>
                  {isPro ? "Manage plan" : "Upgrade to Pro"}
                </Link>
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => onOpenChange(false)}
                className="h-9 rounded-full px-4 text-xs"
              >
                Done
              </Button>
            </div>
          </div>
        ) : (
          <p className="py-4 text-sm text-muted-foreground">Loading usage…</p>
        )}
      </DialogContent>
    </Dialog>
  );
}
