"use client";

import { useAuth } from "@clerk/nextjs";
import { useQuery } from "@tanstack/react-query";
import { BlocksIcon, LockIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { MAX_PROJECT_MCP_SERVERS } from "@/lib/mcp-validation";
import {
  BUILTIN_SKILLS,
  CUSTOM_SKILL_PREFIX,
  MAX_PROJECT_SKILLS,
} from "@/lib/skills-catalog";
import { cn } from "@/lib/utils";
import { useTRPC } from "@/trpc/client";

export interface SkillsPickerProps {
  selectedSkills: string[];
  onChangeSkills: (skills: string[]) => void;
  selectedMcpIds: string[];
  onChangeMcpIds: (mcpIds: string[]) => void;
  disabled?: boolean;
  className?: string;
}

export function SkillsPicker({
  selectedSkills,
  onChangeSkills,
  selectedMcpIds,
  onChangeMcpIds,
  disabled,
  className,
}: SkillsPickerProps) {
  const trpc = useTRPC();
  const { isSignedIn } = useAuth();

  const libraryQuery = useQuery({
    ...trpc.extensions.listLibrary.queryOptions(),
    enabled: isSignedIn === true,
  });

  const customSkills = libraryQuery.data?.customSkills ?? [];
  const mcpServers = libraryQuery.data?.mcpServers ?? [];
  const totalCount = selectedSkills.length + selectedMcpIds.length;

  const toggleSkill = (skillId: string) => {
    if (selectedSkills.includes(skillId)) {
      onChangeSkills(selectedSkills.filter((id) => id !== skillId));
      return;
    }
    if (selectedSkills.length >= MAX_PROJECT_SKILLS) return;
    onChangeSkills([...selectedSkills, skillId]);
  };

  const toggleMcp = (mcpId: string) => {
    if (selectedMcpIds.includes(mcpId)) {
      onChangeMcpIds(selectedMcpIds.filter((id) => id !== mcpId));
      return;
    }
    if (selectedMcpIds.length >= MAX_PROJECT_MCP_SERVERS) return;
    onChangeMcpIds([...selectedMcpIds, mcpId]);
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          disabled={disabled}
          aria-label="Skills and MCP servers"
          className={cn(
            "h-8 max-w-full gap-1.5 rounded-full border-0 bg-muted px-3 text-[13px] font-medium text-foreground shadow-none",
            "hover:bg-muted/80 focus-visible:ring-2 focus-visible:ring-ring",
            className,
          )}
        >
          <BlocksIcon className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">
            {totalCount > 0 ? `Skills & MCP (${totalCount})` : "Skills"}
          </span>
        </Button>
      </PopoverTrigger>

      <PopoverContent
        side="bottom"
        align="start"
        collisionPadding={16}
        className="w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-border p-3"
      >
        <div className="max-h-[min(420px,calc(var(--radix-popover-content-available-height)-24px))] space-y-3 overflow-y-auto pr-0.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-foreground">
              Skills & MCP extensions
            </p>
            {totalCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  onChangeSkills([]);
                  onChangeMcpIds([]);
                }}
                className="rounded-full px-2 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Clear
              </button>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span>Built-in skills</span>
              <span className="font-mono tabular-nums">
                {selectedSkills.length} / {MAX_PROJECT_SKILLS}
              </span>
            </div>
            <div className="space-y-1">
              {BUILTIN_SKILLS.map((skill) => {
                const checked = selectedSkills.includes(skill.id);
                const atLimit = !checked && selectedSkills.length >= MAX_PROJECT_SKILLS;
                return (
                  <label
                    key={skill.id}
                    className={cn(
                      "flex cursor-pointer items-start gap-2.5 rounded-xl px-2 py-1.5 transition-colors hover:bg-muted/70",
                      atLimit && "cursor-not-allowed opacity-50",
                    )}
                  >
                    <Checkbox
                      checked={checked}
                      disabled={atLimit}
                      onCheckedChange={() => toggleSkill(skill.id)}
                      className="mt-0.5"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[12.5px] font-medium text-foreground">
                          {skill.name}
                        </span>
                        <span className="rounded-full bg-muted px-1.5 py-px text-[10px] font-medium text-muted-foreground">
                          {skill.category}
                        </span>
                      </span>
                      <span className="mt-0.5 block text-[11px] leading-snug text-muted-foreground">
                        {skill.tagline}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          {isSignedIn === true && customSkills.length > 0 && (
            <div className="space-y-1.5 border-t border-border pt-2.5">
              <p className="text-[11px] font-medium text-muted-foreground">
                Your custom skills
              </p>
              <div className="space-y-1">
                {customSkills.map((skill) => {
                  const key = `${CUSTOM_SKILL_PREFIX}${skill.id}`;
                  const checked = selectedSkills.includes(key);
                  const atLimit = !checked && selectedSkills.length >= MAX_PROJECT_SKILLS;
                  return (
                    <label
                      key={skill.id}
                      className={cn(
                        "flex cursor-pointer items-start gap-2.5 rounded-xl px-2 py-1.5 transition-colors hover:bg-muted/70",
                        atLimit && "cursor-not-allowed opacity-50",
                      )}
                    >
                      <Checkbox
                        checked={checked}
                        disabled={atLimit}
                        onCheckedChange={() => toggleSkill(key)}
                        className="mt-0.5"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12.5px] font-medium text-foreground">
                          {skill.name}
                        </span>
                        {skill.description && (
                          <span className="block truncate text-[11px] text-muted-foreground">
                            {skill.description}
                          </span>
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {isSignedIn === true ? (
            <div className="space-y-1.5 border-t border-border pt-2.5">
              <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
                <span>MCP servers</span>
                <span className="font-mono tabular-nums">
                  {selectedMcpIds.length} / {MAX_PROJECT_MCP_SERVERS}
                </span>
              </div>

              {mcpServers.length > 0 ? (
                <div className="space-y-1">
                  {mcpServers.map((server) => {
                    const checked = selectedMcpIds.includes(server.id);
                    const atLimit =
                      !checked && selectedMcpIds.length >= MAX_PROJECT_MCP_SERVERS;
                    return (
                      <label
                        key={server.id}
                        className={cn(
                          "flex cursor-pointer items-start gap-2.5 rounded-xl px-2 py-1.5 transition-colors hover:bg-muted/70",
                          atLimit && "cursor-not-allowed opacity-50",
                        )}
                      >
                        <Checkbox
                          checked={checked}
                          disabled={atLimit}
                          onCheckedChange={() => toggleMcp(server.id)}
                          className="mt-0.5"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5">
                            <span className="truncate text-[12.5px] font-medium text-foreground">
                              {server.name}
                            </span>
                            <span className="shrink-0 rounded-full bg-muted px-1.5 py-px font-mono text-[10px] text-muted-foreground">
                              {server.transport === "SSE" ? "SSE" : "HTTP"}
                            </span>
                            {server.hasAuthHeader && (
                              <LockIcon
                                className="size-3 shrink-0 text-muted-foreground"
                                aria-label="Authenticated"
                              />
                            )}
                          </span>
                          <span className="block truncate font-mono text-[10.5px] text-muted-foreground">
                            {server.lastTestedAt
                              ? `${server.toolCount} tool${server.toolCount === 1 ? "" : "s"}`
                              : server.url}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              ) : (
                <p className="rounded-xl bg-muted/50 px-2.5 py-2 text-[11px] leading-relaxed text-muted-foreground">
                  Save custom skills & MCP servers inside any project&apos;s{" "}
                  <span className="font-medium text-foreground">
                    Settings → Skills &amp; MCP
                  </span>
                  .
                </p>
              )}
            </div>
          ) : (
            <p className="border-t border-border pt-2.5 text-[11px] leading-relaxed text-muted-foreground">
              Sign in to save custom skills and connect remote HTTPS MCP servers.
            </p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
