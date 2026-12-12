"use client";

import { useAuth } from "@clerk/nextjs";
import { useQuery } from "@tanstack/react-query";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  GaugeIcon,
  InfoIcon,
  LockIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { UsageDialog } from "@/components/usage-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AI_MODELS,
  DEFAULT_EFFORT,
  EFFORTS,
  EFFORT_LABELS,
  supportsEffort,
  type Effort,
  type ModelId,
  type ModelInfo,
  type ModelProvider,
} from "@/lib/models";
import { cn } from "@/lib/utils";
import { useIsMobile } from "@/hooks/use-mobile";
import { useTRPC } from "@/trpc/client";

interface Props {
  value: string;
  onChange: (value: string) => void;
  effort?: Effort;
  onEffortChange?: (value: Effort) => void;
  disabled?: boolean;
  className?: string;
  /** Lets a visible <label htmlFor> name the trigger. */
  id?: string;
}

const NEW_MODEL_IDS = new Set<string>(["gpt-6.2-astra", "gpt-6.2-sol", "gpt-6-luna"]);
const EFFORT_KEY = "nova-effort";
const EFFORT_EVENT = "nova-effort-change";

function ProviderIcon({ provider, className }: { provider: ModelProvider; className?: string }) {
  if (provider === "google") {
    return (
      <svg viewBox="0 0 24 24" className={cn("size-4 shrink-0", className)} aria-hidden="true">
        <defs>
          <linearGradient id="nova-gemini-star" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#FBBC05" />
            <stop offset="35%" stopColor="#EA4335" />
            <stop offset="70%" stopColor="#4285F4" />
            <stop offset="100%" stopColor="#34A853" />
          </linearGradient>
        </defs>
        <path
          fill="url(#nova-gemini-star)"
          d="M12 2c.7 5.2 4.8 9.3 10 10-5.2.7-9.3 4.8-10 10-.7-5.2-4.8-9.3-10-10 5.2-.7 9.3-4.8 10-10Z"
        />
      </svg>
    );
  }
  if (provider === "anthropic") {
    return (
      <svg viewBox="0 0 24 24" className={cn("size-4 shrink-0 text-[#D97757]", className)} aria-hidden="true">
        <path
          fill="currentColor"
          d="M12 2l1.1 7.2L19.1 5l-4.2 6L22 12l-7.1 1 4.2 6-6-4.2L12 22l-1.1-7.2L4.9 19l4.2-6L2 12l7.1-1-4.2-6 6 4.2L12 2Z"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className={cn("size-4 shrink-0 text-foreground", className)} aria-hidden="true">
      <path
        fill="currentColor"
        d="M19.8 10.2a4.9 4.9 0 0 0-.4-4 5 5 0 0 0-5.4-2.4A4.9 4.9 0 0 0 10.3 2a5 5 0 0 0-4.8 3.5 4.9 4.9 0 0 0-3.3 2.4 5 5 0 0 0 .6 5.8 4.9 4.9 0 0 0 .4 4 5 5 0 0 0 5.4 2.4 4.9 4.9 0 0 0 3.7 1.8 5 5 0 0 0 4.8-3.5 4.9 4.9 0 0 0 3.3-2.4 5 5 0 0 0-.6-5.8ZM12.3 20.5a3.7 3.7 0 0 1-2.4-.9l.1-.1 4-2.3a.6.6 0 0 0 .3-.5v-5.6l1.7 1v4.7a3.7 3.7 0 0 1-3.7 3.7Zm-8-3.4a3.7 3.7 0 0 1-.4-2.5l.1.1 4 2.3a.6.6 0 0 0 .6 0l4.8-2.8v2l-4 2.3a3.7 3.7 0 0 1-5.1-1.4Zm-1-8.6a3.7 3.7 0 0 1 1.9-1.6v4.8a.6.6 0 0 0 .3.5l4.8 2.8-1.7 1-4-2.3a3.7 3.7 0 0 1-1.3-5.2Zm13.8 3.2-4.8-2.8 1.7-1 4 2.3a3.7 3.7 0 0 1-.6 6.7V12a.6.6 0 0 0-.3-.5Zm1.7-2.5-.1-.1-4-2.3a.6.6 0 0 0-.6 0L9.3 9.6v-2l4-2.3a3.7 3.7 0 0 1 5.5 3.9Zm-10.6 3.5-1.7-1V7a3.7 3.7 0 0 1 6.1-2.8l-.1.1-4 2.3a.6.6 0 0 0-.3.5v5.6Zm.9-2L12 9l2.9 1.7v3.4L12 15.8l-2.9-1.7v-3.4Z"
      />
    </svg>
  );
}

/** The chosen effort, remembered in this browser and synced across workspace controls. */
export function useEffort() {
  const [effort, setEffort] = useState<Effort>(DEFAULT_EFFORT);
  useEffect(() => {
    const sync = () => {
      try {
        const saved = localStorage.getItem(EFFORT_KEY);
        if (saved && (EFFORTS as readonly string[]).includes(saved)) setEffort(saved as Effort);
      } catch {}
    };
    sync();
    window.addEventListener(EFFORT_EVENT, sync);
    return () => window.removeEventListener(EFFORT_EVENT, sync);
  }, []);
  const choose = (next: Effort) => {
    setEffort(next);
    try {
      localStorage.setItem(EFFORT_KEY, next);
      window.dispatchEvent(new Event(EFFORT_EVENT));
    } catch {}
  };
  return [effort, choose] as const;
}

export const ModelSelector = ({
  value,
  onChange,
  effort: controlledEffort,
  onEffortChange,
  disabled,
  className,
  id,
}: Props) => {
  const trpc = useTRPC();
  const { isSignedIn } = useAuth();
  const isMobile = useIsMobile();
  const [usageOpen, setUsageOpen] = useState(false);
  const [storedEffort, setStoredEffort] = useEffort();
  const activeEffort = controlledEffort ?? storedEffort;
  const setEffort = onEffortChange ?? setStoredEffort;

  // Usage is per user: never ask for it before Clerk confirms a signed-in user.
  const { data: usage } = useQuery({
    ...trpc.usage.status.queryOptions(),
    enabled: isSignedIn === true,
  });
  const { data: providers } = useQuery({
    ...trpc.models.providers.queryOptions(),
    enabled: isSignedIn === true,
  });

  const isPro = usage?.plan === "PRO";
  const totalCredits = usage?.totalCredits ?? (isPro ? 100 : 5);
  const usedPercent =
    usage && totalCredits > 0
      ? Math.min(100, Math.round((Math.max(0, totalCredits - usage.remainingPoints) / totalCredits) * 100))
      : null;
  const availableModels: ModelInfo[] = Object.values(AI_MODELS).filter((m) =>
    providers ? providers[m.provider] : m.provider === "openai"
  );

  // Order flagship / newest models first so the dropdown matches modern studio pickers.
  const orderedModels = [...availableModels].sort((a, b) => {
    const rank = (m: ModelInfo) => {
      if (m.id === "gpt-6.2-astra") return 0;
      if (m.id === "gpt-6.2-sol") return 1;
      if (m.id === "gpt-5.1") return 2;
      if (m.provider === "google") return 3;
      if (m.provider === "anthropic") return 4;
      if (m.id === "gpt-6.1-terra") return 5;
      if (m.id === "gpt-6-luna") return 6;
      if (m.id === "gpt-4o") return 7;
      if (m.id === "gpt-4o-mini") return 8;
      return 9;
    };
    return rank(a) - rank(b);
  });

  const currentModel = AI_MODELS[value as ModelId];
  const currentHasEffort = currentModel ? supportsEffort(currentModel.id) : false;

  const renderRowBody = (model: ModelInfo, isActive: boolean, locked: boolean) => {
    const hasEffort = supportsEffort(model.id);
    const isNew = NEW_MODEL_IDS.has(model.id);
    const effortText = hasEffort
      ? EFFORT_LABELS[isActive ? activeEffort : DEFAULT_EFFORT]
      : null;

    return (
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <ProviderIcon provider={model.provider} />
        <span className="truncate font-medium text-foreground">{model.name}</span>
        {effortText && (
          <span className="shrink-0 text-muted-foreground">{effortText}</span>
        )}
        {isNew && !locked && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
            New
            <span title={model.description} className="inline-flex">
              <InfoIcon className="size-3 opacity-75" aria-hidden="true" />
            </span>
          </span>
        )}
        {!isNew && !locked && (
          <span
            title={model.description}
            className="inline-flex shrink-0 text-muted-foreground/70"
          >
            <InfoIcon className="size-3.5" aria-hidden="true" />
          </span>
        )}
        {locked && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
            <LockIcon className="size-2.5" aria-hidden="true" />
            Pro
          </span>
        )}
      </span>
    );
  };

  return (
    <>
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button
          id={id}
          type="button"
          disabled={disabled}
          aria-label={id ? undefined : "AI model"}
          className={cn(
            "inline-flex h-8 max-w-full items-center gap-1.5 rounded-full bg-muted px-3 text-[13px] font-medium text-foreground transition-colors",
            "hover:bg-muted/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
            className
          )}
        >
          {currentModel && <ProviderIcon provider={currentModel.provider} className="size-3.5" />}
          <span className="truncate">{currentModel?.name || "Choose model"}</span>
          {currentHasEffort && (
            <span className="shrink-0 text-xs font-normal text-muted-foreground">
              {EFFORT_LABELS[activeEffort]}
            </span>
          )}
          <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="start"
        collisionPadding={16}
        className="w-[320px] max-w-[calc(100vw-2rem)] rounded-2xl border border-border bg-popover p-1.5 shadow-float"
      >
        <p className="px-2.5 pt-1.5 pb-1 text-xs font-medium text-muted-foreground">
          Model
        </p>

        <div className="max-h-[min(360px,calc(var(--radix-dropdown-menu-content-available-height)-84px))] overflow-y-auto">
          {orderedModels.map((model) => {
            const isActive = value === model.id;
            const locked = !isPro && model.tier === "pro";

            if (supportsEffort(model.id) && !locked) {
              if (isMobile) {
                return (
                  <div key={model.id} className="space-y-1">
                    <DropdownMenuItem
                      onSelect={(e) => {
                        if (!isActive) e.preventDefault();
                        onChange(model.id);
                      }}
                      className={cn(
                        "cursor-pointer justify-between gap-2 rounded-xl px-2.5 py-2 text-[13.5px]",
                        isActive && "bg-muted/70"
                      )}
                    >
                      {renderRowBody(model, isActive, false)}
                      {isActive && (
                        <CheckIcon className="size-4 shrink-0 text-foreground" aria-hidden="true" />
                      )}
                    </DropdownMenuItem>
                    {isActive && (
                      <div
                        role="group"
                        aria-label={`${model.name} thinking effort`}
                        className="flex flex-wrap items-center gap-1 px-2.5 pb-1.5"
                      >
                        {EFFORTS.map((level) => {
                          const selected = activeEffort === level;
                          return (
                            <button
                              key={level}
                              type="button"
                              onClick={() => setEffort(level)}
                              aria-pressed={selected}
                              className={cn(
                                "h-7 rounded-full px-2.5 text-xs font-medium transition-colors",
                                selected
                                  ? "bg-primary text-primary-foreground"
                                  : "bg-muted text-muted-foreground hover:text-foreground"
                              )}
                            >
                              {EFFORT_LABELS[level]}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              }

              return (
                <DropdownMenuSub key={model.id}>
                  <DropdownMenuSubTrigger
                    onClick={() => onChange(model.id)}
                    className={cn(
                      "cursor-pointer gap-2 rounded-xl px-2.5 py-2 text-[13.5px]",
                      isActive && "bg-muted/70"
                    )}
                  >
                    {renderRowBody(model, isActive, false)}
                    {isActive && (
                      <CheckIcon className="mr-0.5 size-3.5 shrink-0 text-foreground" aria-hidden="true" />
                    )}
                  </DropdownMenuSubTrigger>
                  <DropdownMenuPortal>
                    <DropdownMenuSubContent
                      collisionPadding={12}
                      className="w-44 rounded-2xl border border-border bg-popover p-1.5 shadow-float"
                    >
                      <p className="px-2.5 pt-1 pb-1 text-[11px] font-medium text-muted-foreground">
                        Thinking effort
                      </p>
                      {EFFORTS.map((level) => {
                        const selected = isActive && activeEffort === level;
                        return (
                          <DropdownMenuItem
                            key={level}
                            onSelect={() => {
                              onChange(model.id);
                              setEffort(level);
                            }}
                            className="cursor-pointer justify-between rounded-xl px-2.5 py-2 text-[13px]"
                          >
                            <span>{EFFORT_LABELS[level]}</span>
                            {selected && (
                              <CheckIcon className="size-3.5 text-foreground" aria-hidden="true" />
                            )}
                          </DropdownMenuItem>
                        );
                      })}
                    </DropdownMenuSubContent>
                  </DropdownMenuPortal>
                </DropdownMenuSub>
              );
            }

            return (
              <DropdownMenuItem
                key={model.id}
                disabled={locked}
                onSelect={() => onChange(model.id)}
                className={cn(
                  "cursor-pointer justify-between gap-2 rounded-xl px-2.5 py-2 text-[13.5px]",
                  isActive && "bg-muted/70"
                )}
              >
                {renderRowBody(model, isActive, locked)}
                {isActive && (
                  <CheckIcon className="size-4 shrink-0 text-foreground" aria-hidden="true" />
                )}
              </DropdownMenuItem>
            );
          })}
        </div>

        <DropdownMenuSeparator className="my-1.5" />

        <DropdownMenuItem
          onSelect={() => setUsageOpen(true)}
          className="cursor-pointer justify-between rounded-xl px-2.5 py-2 text-[13.5px]"
        >
          <span className="flex items-center gap-2.5 font-medium text-foreground">
            <GaugeIcon className="size-4 text-muted-foreground" aria-hidden="true" />
            <span>View Usage</span>
          </span>
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {usedPercent !== null && (
              <span className="font-mono tabular-nums">
                {usedPercent}% used
              </span>
            )}
            <ChevronRightIcon className="size-3.5" aria-hidden="true" />
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>

    <UsageDialog open={usageOpen} onOpenChange={setUsageOpen} usage={usage} />
    </>
  );
};

/**
 * Kept as a no-op export for backwards compatibility; effort is now chosen
 * directly inside ModelSelector's submenu.
 */
export const EffortSelector = (_props: {
  model: string;
  value: Effort;
  onChange: (value: Effort) => void;
  disabled?: boolean;
}) => {
  void _props;
  return null;
};
