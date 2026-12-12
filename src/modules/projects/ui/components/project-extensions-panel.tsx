"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircleIcon,
  BlocksIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  Loader2Icon,
  LockIcon,
  PlugIcon,
  PlusIcon,
  Trash2Icon,
  WrenchIcon,
} from "lucide-react";
import { toast } from "sonner";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  MAX_PROJECT_MCP_SERVERS,
  MCP_PRESETS,
  type McpTransportValue,
  parseAuthHeaderInput,
  validateMcpServerUrl,
} from "@/lib/mcp-validation";
import {
  CUSTOM_SKILL_PREFIX,
  MAX_CUSTOM_SKILL_CONTENT_CHARS,
  MAX_PROJECT_SKILLS,
  parseSkillMarkdown,
} from "@/lib/skills-catalog";
import { cn } from "@/lib/utils";
import { useTRPC } from "@/trpc/client";

export interface ProjectExtensionsPanelProps {
  projectId: string;
}

export function ProjectExtensionsPanel({ projectId }: ProjectExtensionsPanelProps) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();

  const libraryQuery = useQuery(trpc.extensions.listLibrary.queryOptions());
  const projectExtQuery = useQuery(
    trpc.extensions.getProjectExtensions.queryOptions({ projectId }),
  );

  // Add custom skill form state
  const [showSkillForm, setShowSkillForm] = useState(false);
  const [skillName, setSkillName] = useState("");
  const [skillDescription, setSkillDescription] = useState("");
  const [skillContent, setSkillContent] = useState("");
  const [skillFormError, setSkillFormError] = useState<string | null>(null);
  const [deletingSkillId, setDeletingSkillId] = useState<string | null>(null);

  // Add MCP server form state
  const [showMcpForm, setShowMcpForm] = useState(false);
  const [mcpName, setMcpName] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpTransport, setMcpTransport] = useState<McpTransportValue>("STREAMABLE_HTTP");
  const [mcpAuthHeader, setMcpAuthHeader] = useState("");
  const [mcpFormError, setMcpFormError] = useState<string | null>(null);
  const [testingMcpId, setTestingMcpId] = useState<string | null>(null);
  const [deletingMcpId, setDeletingMcpId] = useState<string | null>(null);
  const [expandedToolsIds, setExpandedToolsIds] = useState<Record<string, boolean>>({});

  const invalidateExtensions = () => {
    void queryClient.invalidateQueries({
      queryKey: trpc.extensions.listLibrary.queryKey(),
    });
    void queryClient.invalidateQueries({
      queryKey: trpc.extensions.getProjectExtensions.queryKey({ projectId }),
    });
    void queryClient.invalidateQueries(
      trpc.projects.getOne.queryOptions({ id: projectId }),
    );
  };

  const setExtensionsMutation = useMutation(
    trpc.extensions.setProjectExtensions.mutationOptions({
      onSuccess: (updated) => {
        queryClient.setQueryData(
          trpc.extensions.getProjectExtensions.queryKey({ projectId }),
          updated,
        );
        void queryClient.invalidateQueries(
          trpc.projects.getOne.queryOptions({ id: projectId }),
        );
      },
      onError: (error) => {
        toast.error(error.message);
      },
    }),
  );

  const createSkillMutation = useMutation(
    trpc.extensions.createSkill.mutationOptions({
      onSuccess: (created) => {
        setSkillName("");
        setSkillDescription("");
        setSkillContent("");
        setSkillFormError(null);
        setShowSkillForm(false);
        invalidateExtensions();
        toast.success(`Saved skill "${created.name}"`);

        const currentSkills = projectExtQuery.data?.enabledSkills ?? [];
        const currentMcpIds = projectExtQuery.data?.enabledMcpIds ?? [];
        const customKey = `${CUSTOM_SKILL_PREFIX}${created.id}`;
        if (
          currentSkills.length < MAX_PROJECT_SKILLS &&
          !currentSkills.includes(customKey)
        ) {
          setExtensionsMutation.mutate({
            projectId,
            enabledSkills: [...currentSkills, customKey],
            enabledMcpIds: currentMcpIds,
          });
        }
      },
      onError: (error) => {
        setSkillFormError(error.message);
        toast.error(error.message);
      },
    }),
  );

  const deleteSkillMutation = useMutation(
    trpc.extensions.deleteSkill.mutationOptions({
      onSuccess: () => {
        invalidateExtensions();
        toast.success("Deleted custom skill");
      },
      onError: (error) => {
        toast.error(error.message);
      },
      onSettled: () => {
        setDeletingSkillId(null);
      },
    }),
  );

  const createMcpMutation = useMutation(
    trpc.extensions.createMcpServer.mutationOptions({
      onSuccess: (created) => {
        setMcpName("");
        setMcpUrl("");
        setMcpTransport("STREAMABLE_HTTP");
        setMcpAuthHeader("");
        setMcpFormError(null);
        setShowMcpForm(false);
        invalidateExtensions();
        toast.success(`Saved MCP server "${created.name}"`);

        const currentSkills = projectExtQuery.data?.enabledSkills ?? [];
        const currentMcpIds = projectExtQuery.data?.enabledMcpIds ?? [];
        if (
          currentMcpIds.length < MAX_PROJECT_MCP_SERVERS &&
          !currentMcpIds.includes(created.id)
        ) {
          setExtensionsMutation.mutate({
            projectId,
            enabledSkills: currentSkills,
            enabledMcpIds: [...currentMcpIds, created.id],
          });
        }
      },
      onError: (error) => {
        setMcpFormError(error.message);
        toast.error(error.message);
      },
    }),
  );

  const deleteMcpMutation = useMutation(
    trpc.extensions.deleteMcpServer.mutationOptions({
      onSuccess: () => {
        invalidateExtensions();
        toast.success("Removed MCP server");
      },
      onError: (error) => {
        toast.error(error.message);
      },
      onSettled: () => {
        setDeletingMcpId(null);
      },
    }),
  );

  const testMcpMutation = useMutation(
    trpc.extensions.testMcpServer.mutationOptions({
      onSuccess: (res, vars) => {
        setExpandedToolsIds((prev) => ({ ...prev, [vars.id]: true }));
        invalidateExtensions();
        toast.success(
          `Connected — discovered ${res.toolCount} tool${res.toolCount === 1 ? "" : "s"}`,
        );
      },
      onError: (error) => {
        toast.error(error.message);
      },
      onSettled: () => {
        setTestingMcpId(null);
      },
    }),
  );

  const enabledSkills = projectExtQuery.data?.enabledSkills ?? [];
  const enabledMcpIds = projectExtQuery.data?.enabledMcpIds ?? [];
  const builtInSkills = libraryQuery.data?.builtInSkills ?? [];
  const customSkills = libraryQuery.data?.customSkills ?? [];
  const mcpServers = libraryQuery.data?.mcpServers ?? [];
  const encryptionConfigured = libraryQuery.data?.encryptionConfigured ?? false;

  const isLoading = libraryQuery.isLoading || projectExtQuery.isLoading;
  const loadError = libraryQuery.error ?? projectExtQuery.error;

  const handleToggleSkill = (skillKey: string, nextChecked: boolean) => {
    const nextSkills = nextChecked
      ? enabledSkills.includes(skillKey)
        ? enabledSkills
        : [...enabledSkills, skillKey]
      : enabledSkills.filter((item) => item !== skillKey);

    if (nextSkills.length > MAX_PROJECT_SKILLS) {
      toast.error(`At most ${MAX_PROJECT_SKILLS} skills can be enabled per project.`);
      return;
    }

    setExtensionsMutation.mutate({
      projectId,
      enabledSkills: nextSkills,
      enabledMcpIds,
    });
  };

  const handleToggleMcp = (mcpId: string, nextChecked: boolean) => {
    const nextMcpIds = nextChecked
      ? enabledMcpIds.includes(mcpId)
        ? enabledMcpIds
        : [...enabledMcpIds, mcpId]
      : enabledMcpIds.filter((item) => item !== mcpId);

    if (nextMcpIds.length > MAX_PROJECT_MCP_SERVERS) {
      toast.error(
        `At most ${MAX_PROJECT_MCP_SERVERS} MCP servers can be enabled per project.`,
      );
      return;
    }

    setExtensionsMutation.mutate({
      projectId,
      enabledSkills,
      enabledMcpIds: nextMcpIds,
    });
  };

  const handleSkillContentChange = (nextVal: string) => {
    setSkillContent(nextVal);
    if (nextVal.trimStart().startsWith("---")) {
      const parsed = parseSkillMarkdown(nextVal);
      if (parsed.name && !skillName.trim()) {
        setSkillName(parsed.name.slice(0, 80));
      }
      if (parsed.description && !skillDescription.trim()) {
        setSkillDescription(parsed.description.slice(0, 240));
      }
    }
  };

  const handleCreateSkill = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSkillFormError(null);

    const parsed = parseSkillMarkdown(skillContent);
    const resolvedName = (skillName.trim() || parsed.name?.trim() || "").slice(0, 80);
    const resolvedDesc = (
      skillDescription.trim() ||
      parsed.description?.trim() ||
      ""
    ).slice(0, 240);
    const body = parsed.content.trim();

    if (!resolvedName) {
      setSkillFormError("Enter a skill name (or include `name:` in YAML frontmatter).");
      return;
    }
    if (!body) {
      setSkillFormError("Skill instructions cannot be empty.");
      return;
    }
    if (body.length > MAX_CUSTOM_SKILL_CONTENT_CHARS) {
      setSkillFormError(
        `Skill instructions must be at most ${MAX_CUSTOM_SKILL_CONTENT_CHARS.toLocaleString()} characters.`,
      );
      return;
    }

    createSkillMutation.mutate({
      name: resolvedName,
      description: resolvedDesc || undefined,
      content: skillContent,
    });
  };

  const handleCreateMcp = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setMcpFormError(null);

    const cleanName = mcpName.trim();
    if (!cleanName) {
      setMcpFormError("Server name is required.");
      return;
    }

    const urlCheck = validateMcpServerUrl(mcpUrl);
    if (!urlCheck.ok) {
      setMcpFormError(urlCheck.error);
      return;
    }

    if (mcpAuthHeader) {
      const authCheck = parseAuthHeaderInput(mcpAuthHeader);
      if (!authCheck.ok) {
        setMcpFormError(authCheck.error);
        return;
      }
      if (Object.keys(authCheck.headers).length > 0 && !encryptionConfigured) {
        setMcpFormError(
          "NOVA_ENV_ENCRYPTION_KEY is required on the server to encrypt MCP auth headers.",
        );
        return;
      }
    }

    createMcpMutation.mutate({
      name: cleanName,
      url: urlCheck.url,
      transport: mcpTransport,
      ...(mcpAuthHeader.trim() ? { authHeader: mcpAuthHeader } : {}),
    });
  };

  const applyPreset = (presetId: string) => {
    const preset = MCP_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setMcpFormError(null);
    setMcpTransport(preset.transport);
    if (preset.url) {
      setMcpName(preset.name);
      setMcpUrl(preset.url);
    } else if (mcpUrl === "https://mcp.context7.com/mcp") {
      setMcpName("");
      setMcpUrl("");
    }
  };

  if (isLoading) {
    return (
      <div className="flex flex-col gap-3" role="status" aria-label="Loading skills and MCP">
        <div className="h-16 w-full animate-pulse rounded-2xl bg-muted" />
        <div className="h-24 w-full animate-pulse rounded-2xl bg-muted" />
        <div className="h-24 w-full animate-pulse rounded-2xl bg-muted" />
      </div>
    );
  }

  if (loadError) {
    return (
      <div
        role="alert"
        className="flex items-start gap-2.5 rounded-xl border border-destructive/30 bg-destructive-soft px-3.5 py-3 text-xs text-destructive"
      >
        <AlertCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>{loadError.message}</span>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-6 bg-card text-foreground">
      {/* Section 1: Skills */}
      <section aria-label="Project skills" className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-foreground">
              <BlocksIcon className="size-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold tracking-tight text-foreground">
                Skills
              </h3>
              <p className="text-xs text-muted-foreground">
                Reusable guidelines injected into builds.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="rounded-full border border-border bg-muted/50 px-2.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-muted-foreground">
              {enabledSkills.length} / {MAX_PROJECT_SKILLS}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setSkillFormError(null);
                setShowSkillForm((prev) => !prev);
              }}
              className="h-8 gap-1 rounded-full px-3 text-xs font-medium"
            >
              <PlusIcon className="size-3.5" aria-hidden />
              Add skill
            </Button>
          </div>
        </div>

        {showSkillForm && (
          <form
            onSubmit={handleCreateSkill}
            className="flex flex-col gap-3 rounded-2xl border border-border bg-muted/30 p-3.5"
          >
            <p className="text-xs text-muted-foreground">
              Write Markdown instructions or paste a{" "}
              <code className="font-mono">SKILL.md</code> with YAML frontmatter to
              auto-fill the name and description.
            </p>

            <div className="grid gap-2.5 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`skill-name-${projectId}`} className="text-xs font-medium">
                  Name
                </Label>
                <Input
                  id={`skill-name-${projectId}`}
                  value={skillName}
                  onChange={(e) => setSkillName(e.target.value)}
                  placeholder="API & Stripe standards"
                  maxLength={80}
                  disabled={createSkillMutation.isPending}
                  className="h-9 rounded-xl bg-card text-xs"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`skill-desc-${projectId}`} className="text-xs font-medium">
                  Short description
                </Label>
                <Input
                  id={`skill-desc-${projectId}`}
                  value={skillDescription}
                  onChange={(e) => setSkillDescription(e.target.value)}
                  placeholder="Optional summary"
                  maxLength={240}
                  disabled={createSkillMutation.isPending}
                  className="h-9 rounded-xl bg-card text-xs"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`skill-content-${projectId}`} className="text-xs font-medium">
                Markdown instructions
              </Label>
              <Textarea
                id={`skill-content-${projectId}`}
                value={skillContent}
                onChange={(e) => handleSkillContentChange(e.target.value)}
                placeholder={"---\nname: My Custom Skill\ndescription: Short summary\n---\n\n- Always validate payloads with Zod..."}
                maxLength={16000}
                disabled={createSkillMutation.isPending}
                className="min-h-28 rounded-xl bg-card font-mono text-xs"
              />
            </div>

            {skillFormError && (
              <p role="alert" className="text-xs text-destructive">
                {skillFormError}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={createSkillMutation.isPending}
                onClick={() => setShowSkillForm(false)}
                className="h-8 rounded-full px-3 text-xs"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={createSkillMutation.isPending || !skillContent.trim()}
                className="h-8 rounded-full px-4 text-xs font-medium"
              >
                {createSkillMutation.isPending ? (
                  <>
                    <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                    Saving
                  </>
                ) : (
                  "Save skill"
                )}
              </Button>
            </div>
          </form>
        )}

        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          {builtInSkills.map((skill) => {
            const checked = enabledSkills.includes(skill.id);
            const atLimit = !checked && enabledSkills.length >= MAX_PROJECT_SKILLS;
            const switchId = `builtin-skill-${projectId}-${skill.id}`;
            return (
              <li
                key={skill.id}
                className="flex items-start justify-between gap-3 px-3.5 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Label
                      htmlFor={switchId}
                      className="cursor-pointer text-xs font-semibold text-foreground"
                    >
                      {skill.name}
                    </Label>
                    <span className="rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                      {skill.category}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs leading-snug text-muted-foreground">
                    {skill.tagline}
                  </p>
                </div>

                <Switch
                  id={switchId}
                  checked={checked}
                  disabled={atLimit || setExtensionsMutation.isPending}
                  onCheckedChange={(next) => handleToggleSkill(skill.id, next)}
                  className="mt-0.5 shrink-0"
                />
              </li>
            );
          })}

          {customSkills.map((skill) => {
            const skillKey = `${CUSTOM_SKILL_PREFIX}${skill.id}`;
            const checked = enabledSkills.includes(skillKey);
            const atLimit = !checked && enabledSkills.length >= MAX_PROJECT_SKILLS;
            const isDeleting =
              deletingSkillId === skill.id && deleteSkillMutation.isPending;
            const switchId = `custom-skill-${projectId}-${skill.id}`;

            return (
              <li
                key={skill.id}
                className="flex items-start justify-between gap-3 px-3.5 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Label
                      htmlFor={switchId}
                      className="cursor-pointer truncate text-xs font-semibold text-foreground"
                    >
                      {skill.name}
                    </Label>
                    <Badge
                      variant="outline"
                      className="rounded-full px-2 py-0 text-[10px] font-medium text-muted-foreground"
                    >
                      Custom
                    </Badge>
                  </div>
                  {skill.description ? (
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      {skill.description}
                    </p>
                  ) : (
                    <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                      /{skill.slug}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    disabled={isDeleting}
                    onClick={() => {
                      setDeletingSkillId(skill.id);
                      deleteSkillMutation.mutate({ id: skill.id });
                    }}
                    aria-label={`Delete skill ${skill.name}`}
                    className="size-7 rounded-full text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
                  >
                    {isDeleting ? (
                      <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                    ) : (
                      <Trash2Icon className="size-3.5" aria-hidden />
                    )}
                  </Button>

                  <Switch
                    id={switchId}
                    checked={checked}
                    disabled={atLimit || setExtensionsMutation.isPending}
                    onCheckedChange={(next) => handleToggleSkill(skillKey, next)}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      {/* Section 2: Remote HTTPS MCP Servers */}
      <section
        aria-label="MCP servers"
        className="flex min-w-0 flex-col gap-3 border-t border-border pt-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-foreground">
              <PlugIcon className="size-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold tracking-tight text-foreground">
                MCP Servers
              </h3>
              <p className="text-xs text-muted-foreground">
                Remote HTTPS tool servers attached to builds.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="rounded-full border border-border bg-muted/50 px-2.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-muted-foreground">
              {enabledMcpIds.length} / {MAX_PROJECT_MCP_SERVERS}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setMcpFormError(null);
                setShowMcpForm((prev) => !prev);
              }}
              className="h-8 gap-1 rounded-full px-3 text-xs font-medium"
            >
              <PlusIcon className="size-3.5" aria-hidden />
              Add MCP
            </Button>
          </div>
        </div>

        {!encryptionConfigured && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/50 px-3.5 py-2.5 text-xs text-muted-foreground"
          >
            <LockIcon className="mt-0.5 size-4 shrink-0 text-foreground" aria-hidden />
            <p>
              Set <code className="font-mono">NOVA_ENV_ENCRYPTION_KEY</code> to save
              encrypted auth headers. Public HTTPS MCP servers without auth headers
              work without it.
            </p>
          </div>
        )}

        {showMcpForm && (
          <form
            onSubmit={handleCreateMcp}
            className="flex flex-col gap-3 rounded-2xl border border-border bg-muted/30 p-3.5"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-muted-foreground">
                Presets:
              </span>
              {MCP_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset.id)}
                  title={preset.description}
                  className="rounded-full border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {preset.name}
                </button>
              ))}
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`mcp-name-${projectId}`} className="text-xs font-medium">
                  Name
                </Label>
                <Input
                  id={`mcp-name-${projectId}`}
                  value={mcpName}
                  onChange={(e) => setMcpName(e.target.value)}
                  placeholder="Context7 Docs"
                  maxLength={60}
                  disabled={createMcpMutation.isPending}
                  className="h-9 rounded-xl bg-card text-xs"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`mcp-transport-${projectId}`} className="text-xs font-medium">
                  Transport
                </Label>
                <Select
                  value={mcpTransport}
                  onValueChange={(next) => {
                    if (next === "STREAMABLE_HTTP" || next === "SSE") {
                      setMcpTransport(next);
                    }
                  }}
                  disabled={createMcpMutation.isPending}
                >
                  <SelectTrigger
                    id={`mcp-transport-${projectId}`}
                    className="h-9 w-full rounded-xl bg-card text-xs"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="rounded-xl">
                    <SelectItem value="STREAMABLE_HTTP" className="text-xs">
                      Streamable HTTP (HTTPS)
                    </SelectItem>
                    <SelectItem value="SSE" className="text-xs">
                      SSE (Legacy HTTPS)
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`mcp-url-${projectId}`} className="text-xs font-medium">
                HTTPS URL
              </Label>
              <Input
                id={`mcp-url-${projectId}`}
                value={mcpUrl}
                onChange={(e) => setMcpUrl(e.target.value)}
                placeholder="https://mcp.context7.com/mcp"
                spellCheck={false}
                autoComplete="off"
                maxLength={2048}
                disabled={createMcpMutation.isPending}
                className="h-9 rounded-xl bg-card font-mono text-xs"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`mcp-auth-${projectId}`} className="text-xs font-medium">
                Auth Header (optional)
              </Label>
              <Input
                id={`mcp-auth-${projectId}`}
                type="password"
                value={mcpAuthHeader}
                onChange={(e) => setMcpAuthHeader(e.target.value)}
                placeholder='Bearer tok_... or {"Authorization":"Bearer ..."}'
                autoComplete="new-password"
                maxLength={4096}
                disabled={createMcpMutation.isPending}
                className="h-9 rounded-xl bg-card font-mono text-xs"
              />
              <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                <LockIcon className="size-3 shrink-0" aria-hidden />
                Encrypted at rest with AES-256-GCM. Never shown again.
              </p>
            </div>

            {mcpFormError && (
              <p role="alert" className="text-xs text-destructive">
                {mcpFormError}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={createMcpMutation.isPending}
                onClick={() => setShowMcpForm(false)}
                className="h-8 rounded-full px-3 text-xs"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={
                  createMcpMutation.isPending || !mcpName.trim() || !mcpUrl.trim()
                }
                className="h-8 rounded-full px-4 text-xs font-medium"
              >
                {createMcpMutation.isPending ? (
                  <>
                    <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                    Saving
                  </>
                ) : (
                  "Save server"
                )}
              </Button>
            </div>
          </form>
        )}

        {mcpServers.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border px-4 py-5 text-center text-xs text-muted-foreground">
            No MCP servers saved yet. Add a remote HTTPS endpoint like Context7 Docs.
          </div>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {mcpServers.map((server) => {
              const checked = enabledMcpIds.includes(server.id);
              const atLimit =
                !checked && enabledMcpIds.length >= MAX_PROJECT_MCP_SERVERS;
              const isTesting =
                testingMcpId === server.id && testMcpMutation.isPending;
              const isDeleting =
                deletingMcpId === server.id && deleteMcpMutation.isPending;
              const expanded = Boolean(expandedToolsIds[server.id]);
              const switchId = `mcp-server-${projectId}-${server.id}`;

              return (
                <li
                  key={server.id}
                  className="flex min-w-0 flex-col gap-2 rounded-2xl border border-border bg-card p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Label
                          htmlFor={switchId}
                          className="cursor-pointer truncate text-xs font-semibold text-foreground"
                        >
                          {server.name}
                        </Label>
                        <span className="rounded-full border border-border bg-muted/50 px-2 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
                          {server.transport === "SSE" ? "SSE" : "HTTP"}
                        </span>
                        {server.hasAuthHeader && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                            <LockIcon className="size-2.5" aria-hidden />
                            Auth
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                        {server.url}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isTesting}
                        onClick={() => {
                          setTestingMcpId(server.id);
                          testMcpMutation.mutate({ id: server.id });
                        }}
                        className="h-7 gap-1 rounded-full px-2.5 text-[11px] font-medium"
                      >
                        {isTesting ? (
                          <Loader2Icon className="size-3 animate-spin" aria-hidden />
                        ) : (
                          <WrenchIcon className="size-3" aria-hidden />
                        )}
                        Test
                      </Button>

                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        disabled={isDeleting}
                        onClick={() => {
                          setDeletingMcpId(server.id);
                          deleteMcpMutation.mutate({ id: server.id });
                        }}
                        aria-label={`Delete MCP server ${server.name}`}
                        className="size-7 rounded-full text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
                      >
                        {isDeleting ? (
                          <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                        ) : (
                          <Trash2Icon className="size-3.5" aria-hidden />
                        )}
                      </Button>

                      <Switch
                        id={switchId}
                        checked={checked}
                        disabled={atLimit || setExtensionsMutation.isPending}
                        onCheckedChange={(next) => handleToggleMcp(server.id, next)}
                      />
                    </div>
                  </div>

                  {(server.lastTestedAt || server.cachedTools.length > 0) && (
                    <div className="border-t border-border/70 pt-2">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedToolsIds((prev) => ({
                            ...prev,
                            [server.id]: !prev[server.id],
                          }))
                        }
                        className={cn(
                          "flex w-full items-center justify-between gap-2 text-left text-[11px] font-medium text-muted-foreground hover:text-foreground",
                          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-lg",
                        )}
                      >
                        <span className="tabular-nums">
                          {server.toolCount} tool{server.toolCount === 1 ? "" : "s"}{" "}
                          discovered
                        </span>
                        {server.cachedTools.length > 0 &&
                          (expanded ? (
                            <ChevronUpIcon className="size-3.5" aria-hidden />
                          ) : (
                            <ChevronDownIcon className="size-3.5" aria-hidden />
                          ))}
                      </button>

                      {expanded && server.cachedTools.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {server.cachedTools.map((tool) => (
                            <span
                              key={tool.name}
                              title={tool.description || tool.name}
                              className="max-w-full truncate rounded-full border border-border bg-muted/40 px-2.5 py-0.5 font-mono text-[11px] text-foreground"
                            >
                              {tool.name}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
