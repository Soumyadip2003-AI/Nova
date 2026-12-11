"use client";

import { PaletteIcon } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DESIGN_PRESETS,
  getDesignPreset,
  isDesignPresetId,
  type DesignPresetId,
} from "@/lib/design-presets";
import { cn } from "@/lib/utils";

export type DesignPresetValue = DesignPresetId | "auto";

interface Props {
  value: DesignPresetValue;
  onChange: (value: DesignPresetValue) => void;
  disabled?: boolean;
  className?: string;
  /** Lets a visible <label htmlFor> name the trigger. */
  id?: string;
}

function SwatchDots({ swatches }: { swatches: readonly [string, string, string] }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5" aria-hidden="true">
      {swatches.map((hex, index) => (
        <span
          key={`${hex}-${index}`}
          className="size-2 rounded-full ring-1 ring-black/15 dark:ring-white/20"
          style={{ backgroundColor: hex }}
        />
      ))}
    </span>
  );
}

export const DesignPresetSelector = ({
  value,
  onChange,
  disabled,
  className,
  id,
}: Props) => {
  const activePreset = isDesignPresetId(value) ? getDesignPreset(value) : null;
  const selectValue: DesignPresetValue = activePreset ? activePreset.id : "auto";

  return (
    <Select
      value={selectValue}
      onValueChange={(next) => {
        if (!next) return;
        if (next === "auto" || isDesignPresetId(next)) {
          onChange(next);
        }
      }}
      disabled={disabled}
    >
      <SelectTrigger
        id={id}
        aria-label={id ? undefined : "Design style"}
        size="sm"
        className={cn(
          "h-8 max-w-full gap-1.5 rounded-full border-0 bg-muted px-3 text-[13px] font-medium text-foreground shadow-none",
          "hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
          className
        )}
      >
        <SelectValue>
          {activePreset ? (
            <span className="flex min-w-0 items-center gap-2">
              <SwatchDots swatches={activePreset.swatches} />
              <span className="truncate">{activePreset.name}</span>
            </span>
          ) : (
            <span className="flex items-center gap-1.5">
              <PaletteIcon className="size-3.5" aria-hidden="true" />
              <span>Auto style</span>
            </span>
          )}
        </SelectValue>
      </SelectTrigger>
      <SelectContent
        align="start"
        className="min-w-[260px] rounded-2xl border border-border"
      >
        <SelectGroup>
          <SelectLabel className="text-xs font-medium text-muted-foreground">
            Visual style
          </SelectLabel>
          <SelectItem value="auto" className="rounded-xl">
            <span className="flex items-center gap-2.5 py-0.5">
              <span className="flex w-[30px] shrink-0 items-center justify-center">
                <PaletteIcon
                  className="size-3.5 text-muted-foreground"
                  aria-hidden="true"
                />
              </span>
              <span className="flex flex-col text-left leading-tight">
                <span className="text-[13px] font-medium text-foreground">
                  Auto style
                </span>
                <span className="text-[11.5px] text-muted-foreground">
                  Match the prompt automatically
                </span>
              </span>
            </span>
          </SelectItem>
        </SelectGroup>

        <SelectSeparator />

        <SelectGroup>
          <SelectLabel className="text-xs font-medium text-muted-foreground">
            Presets
          </SelectLabel>
          {DESIGN_PRESETS.map((preset) => (
            <SelectItem key={preset.id} value={preset.id} className="rounded-xl">
              <span className="flex items-center gap-2.5 py-0.5">
                <span className="flex w-[30px] shrink-0 items-center justify-center">
                  <SwatchDots swatches={preset.swatches} />
                </span>
                <span className="flex flex-col text-left leading-tight">
                  <span className="text-[13px] font-medium text-foreground">
                    {preset.name}
                  </span>
                  <span className="text-[11.5px] text-muted-foreground">
                    {preset.tagline}
                  </span>
                </span>
              </span>
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
};
