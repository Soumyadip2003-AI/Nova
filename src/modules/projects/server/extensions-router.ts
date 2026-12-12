import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { prisma } from "@/lib/db";
import { encryptSecret, isEnvEncryptionConfigured } from "@/lib/env-crypto";
import {
  type McpDiscoveredTool,
  decryptStoredMcpHeaders,
  probeMcpServer,
  validateOwnerExtensions,
} from "@/lib/mcp-client";
import {
  MAX_MCP_AUTH_HEADER_CHARS,
  MAX_PROJECT_MCP_SERVERS,
  parseAuthHeaderInput,
  validateMcpServerUrl,
} from "@/lib/mcp-validation";
import { requireProjectAccess } from "@/lib/project-access";
import { redactSecretTokens } from "@/lib/publish-helpers";
import {
  BUILTIN_SKILLS,
  CUSTOM_SKILL_PREFIX,
  MAX_CUSTOM_SKILL_CONTENT_CHARS,
  MAX_PROJECT_SKILLS,
  parseSkillMarkdown,
  toSkillSlug,
} from "@/lib/skills-catalog";
import { createTRPCRouter, protectedProcedure } from "@/trpc/init";

const MAX_CUSTOM_SKILLS_PER_USER = 30;
const MAX_MCP_SERVERS_PER_USER = 15;

function parseCachedTools(raw: unknown): McpDiscoveredTool[] {
  if (!Array.isArray(raw)) return [];
  const tools: McpDiscoveredTool[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const candidate = entry as { name?: unknown; description?: unknown };
    if (typeof candidate.name !== "string" || !candidate.name.trim()) continue;
    tools.push({
      name: candidate.name,
      description: typeof candidate.description === "string" ? candidate.description : "",
    });
  }
  return tools;
}

function toSafeMcpServerSummary(row: {
  id: string;
  userId: string;
  name: string;
  url: string;
  transport: "STREAMABLE_HTTP" | "SSE";
  authHeaderEnc: string | null;
  toolCount: number;
  cachedTools: unknown;
  lastTestedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    transport: row.transport,
    hasAuthHeader: Boolean(row.authHeaderEnc),
    toolCount: row.toolCount,
    cachedTools: parseCachedTools(row.cachedTools),
    lastTestedAt: row.lastTestedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

async function allocateUniqueSkillSlug(userId: string, name: string): Promise<string> {
  const baseSlug = toSkillSlug(name);
  const existing = await prisma.userSkill.findMany({
    where: {
      userId,
      slug: { startsWith: baseSlug },
    },
    select: { slug: true },
  });
  const used = new Set(existing.map((item) => item.slug));
  if (!used.has(baseSlug)) return baseSlug;

  for (let i = 2; i < 1000; i++) {
    const suffix = `-${i}`;
    const candidate = `${baseSlug.slice(0, Math.max(1, 48 - suffix.length))}${suffix}`;
    if (!used.has(candidate)) {
      return candidate;
    }
  }

  return `${baseSlug.slice(0, 38)}-${Date.now().toString(36)}`;
}

export const extensionsRouter = createTRPCRouter({
  listLibrary: protectedProcedure.query(async ({ ctx }) => {
    const [customSkills, mcpRows] = await Promise.all([
      prisma.userSkill.findMany({
        where: { userId: ctx.auth.userId },
        orderBy: { updatedAt: "desc" },
      }),
      prisma.userMcpServer.findMany({
        where: { userId: ctx.auth.userId },
        orderBy: { createdAt: "desc" },
      }),
    ]);

    return {
      builtInSkills: BUILTIN_SKILLS,
      customSkills,
      mcpServers: mcpRows.map(toSafeMcpServerSummary),
      encryptionConfigured: isEnvEncryptionConfigured(),
    };
  }),

  createSkill: protectedProcedure
    .input(
      z.object({
        name: z.string().trim().max(80).optional(),
        description: z.string().trim().max(240).optional(),
        content: z
          .string()
          .min(1, { message: "Skill instructions are required" })
          .max(16_000, { message: "Skill markdown input is too long" }),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const parsed = parseSkillMarkdown(input.content);
      const name = (input.name?.trim() || parsed.name?.trim() || "").slice(0, 80);
      if (!name) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Skill name is required.",
        });
      }

      const description = (input.description?.trim() || parsed.description?.trim() || "").slice(
        0,
        240,
      );
      const content = parsed.content.trim();
      if (!content) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Skill instructions cannot be empty.",
        });
      }
      if (content.length > MAX_CUSTOM_SKILL_CONTENT_CHARS) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Skill instructions must be at most ${MAX_CUSTOM_SKILL_CONTENT_CHARS.toLocaleString()} characters.`,
        });
      }

      const count = await prisma.userSkill.count({
        where: { userId: ctx.auth.userId },
      });
      if (count >= MAX_CUSTOM_SKILLS_PER_USER) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `You can save at most ${MAX_CUSTOM_SKILLS_PER_USER} custom skills.`,
        });
      }

      const slug = await allocateUniqueSkillSlug(ctx.auth.userId, name);
      return prisma.userSkill.create({
        data: {
          userId: ctx.auth.userId,
          slug,
          name,
          description,
          content,
        },
      });
    }),

  updateSkill: protectedProcedure
    .input(
      z.object({
        id: z.string().min(1, { message: "Skill ID is required" }),
        name: z
          .string()
          .trim()
          .min(1, { message: "Skill name is required" })
          .max(80, { message: "Skill name is too long" }),
        description: z.string().trim().max(240).optional(),
        content: z
          .string()
          .min(1, { message: "Skill instructions are required" })
          .max(16_000, { message: "Skill markdown input is too long" }),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const existing = await prisma.userSkill.findFirst({
        where: { id: input.id, userId: ctx.auth.userId },
        select: { id: true },
      });
      if (!existing) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Skill not found." });
      }

      const parsed = parseSkillMarkdown(input.content);
      const content = parsed.content.trim();
      if (!content) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Skill instructions cannot be empty.",
        });
      }
      if (content.length > MAX_CUSTOM_SKILL_CONTENT_CHARS) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Skill instructions must be at most ${MAX_CUSTOM_SKILL_CONTENT_CHARS.toLocaleString()} characters.`,
        });
      }

      const description = (input.description?.trim() || parsed.description?.trim() || "").slice(
        0,
        240,
      );

      return prisma.userSkill.update({
        where: { id: existing.id },
        data: {
          name: input.name,
          description,
          content,
        },
      });
    }),

  deleteSkill: protectedProcedure
    .input(
      z.object({
        id: z.string().min(1, { message: "Skill ID is required" }),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const existing = await prisma.userSkill.findFirst({
        where: { id: input.id, userId: ctx.auth.userId },
        select: { id: true },
      });
      if (!existing) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Skill not found." });
      }

      const skillKey = `${CUSTOM_SKILL_PREFIX}${existing.id}`;
      const projectsWithSkill = await prisma.project.findMany({
        where: {
          userId: ctx.auth.userId,
          enabledSkills: { has: skillKey },
        },
        select: { id: true, enabledSkills: true },
      });

      await prisma.$transaction([
        prisma.userSkill.delete({ where: { id: existing.id } }),
        ...projectsWithSkill.map((proj) =>
          prisma.project.update({
            where: { id: proj.id },
            data: {
              enabledSkills: proj.enabledSkills.filter((item) => item !== skillKey),
            },
          }),
        ),
      ]);

      return { deleted: true };
    }),

  createMcpServer: protectedProcedure
    .input(
      z.object({
        name: z
          .string()
          .trim()
          .min(1, { message: "Server name is required" })
          .max(60, { message: "Server name is too long" }),
        url: z
          .string()
          .trim()
          .min(1, { message: "Server URL is required" })
          .max(2048, { message: "Server URL is too long" }),
        transport: z.enum(["STREAMABLE_HTTP", "SSE"]).default("STREAMABLE_HTTP"),
        authHeader: z
          .string()
          .max(MAX_MCP_AUTH_HEADER_CHARS, {
            message: `Auth header must be at most ${MAX_MCP_AUTH_HEADER_CHARS} characters`,
          })
          .optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const urlCheck = validateMcpServerUrl(input.url);
      if (!urlCheck.ok) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: urlCheck.error,
        });
      }

      const count = await prisma.userMcpServer.count({
        where: { userId: ctx.auth.userId },
      });
      if (count >= MAX_MCP_SERVERS_PER_USER) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `You can save at most ${MAX_MCP_SERVERS_PER_USER} MCP servers.`,
        });
      }

      let authHeaderEnc: string | null = null;
      if (input.authHeader !== undefined) {
        const parsed = parseAuthHeaderInput(input.authHeader);
        if (!parsed.ok) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: parsed.error,
          });
        }
        if (Object.keys(parsed.headers).length > 0) {
          if (!isEnvEncryptionConfigured()) {
            throw new TRPCError({
              code: "PRECONDITION_FAILED",
              message:
                "NOVA_ENV_ENCRYPTION_KEY is required on the server to encrypt MCP auth headers.",
            });
          }
          try {
            authHeaderEnc = encryptSecret(JSON.stringify(parsed.headers));
          } catch (error) {
            const rawMsg =
              error instanceof Error ? error.message : "Could not encrypt auth headers.";
            throw new TRPCError({
              code: "INTERNAL_SERVER_ERROR",
              message: redactSecretTokens(rawMsg, [
                input.authHeader,
                ...Object.values(parsed.headers),
              ]),
            });
          }
        }
      }

      const created = await prisma.userMcpServer.create({
        data: {
          userId: ctx.auth.userId,
          name: input.name,
          url: urlCheck.url,
          transport: input.transport,
          authHeaderEnc,
        },
      });

      return toSafeMcpServerSummary(created);
    }),

  deleteMcpServer: protectedProcedure
    .input(
      z.object({
        id: z.string().min(1, { message: "MCP server ID is required" }),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const existing = await prisma.userMcpServer.findFirst({
        where: { id: input.id, userId: ctx.auth.userId },
        select: { id: true },
      });
      if (!existing) {
        throw new TRPCError({ code: "NOT_FOUND", message: "MCP server not found." });
      }

      const projectsWithMcp = await prisma.project.findMany({
        where: {
          userId: ctx.auth.userId,
          enabledMcpIds: { has: existing.id },
        },
        select: { id: true, enabledMcpIds: true },
      });

      await prisma.$transaction([
        prisma.userMcpServer.delete({ where: { id: existing.id } }),
        ...projectsWithMcp.map((proj) =>
          prisma.project.update({
            where: { id: proj.id },
            data: {
              enabledMcpIds: proj.enabledMcpIds.filter((item) => item !== existing.id),
            },
          }),
        ),
      ]);

      return { deleted: true };
    }),

  testMcpServer: protectedProcedure
    .input(
      z.object({
        id: z.string().min(1, { message: "MCP server ID is required" }),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const server = await prisma.userMcpServer.findFirst({
        where: { id: input.id, userId: ctx.auth.userId },
      });
      if (!server) {
        throw new TRPCError({ code: "NOT_FOUND", message: "MCP server not found." });
      }

      const urlCheck = validateMcpServerUrl(server.url);
      if (!urlCheck.ok) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: urlCheck.error,
        });
      }

      let headers: Record<string, string> | undefined;
      if (server.authHeaderEnc) {
        try {
          headers = decryptStoredMcpHeaders(server.authHeaderEnc);
        } catch (error) {
          throw new TRPCError({
            code: isEnvEncryptionConfigured() ? "BAD_REQUEST" : "PRECONDITION_FAILED",
            message:
              error instanceof Error
                ? error.message
                : "Could not decrypt stored MCP auth headers.",
          });
        }
      }

      try {
        const { tools } = await probeMcpServer({
          url: urlCheck.url,
          transport: server.transport,
          headers,
        });

        const lastTestedAt = new Date();
        await prisma.userMcpServer.update({
          where: { id: server.id },
          data: {
            toolCount: tools.length,
            cachedTools: tools,
            lastTestedAt,
          },
        });

        return {
          toolCount: tools.length,
          tools,
          lastTestedAt,
        };
      } catch (error) {
        const rawMsg =
          error instanceof Error ? error.message : "Could not connect to MCP server.";
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: redactSecretTokens(rawMsg, Object.values(headers ?? {})),
        });
      }
    }),

  getProjectExtensions: protectedProcedure
    .input(
      z.object({
        projectId: z.string().min(1, { message: "Project ID is required" }),
      }),
    )
    .query(async ({ input, ctx }) => {
      const { project } = await requireProjectAccess(
        input.projectId,
        ctx.auth.userId,
        "OWNER",
      );

      return {
        enabledSkills: project.enabledSkills,
        enabledMcpIds: project.enabledMcpIds,
      };
    }),

  setProjectExtensions: protectedProcedure
    .input(
      z.object({
        projectId: z.string().min(1, { message: "Project ID is required" }),
        enabledSkills: z.array(z.string().min(1)).max(MAX_PROJECT_SKILLS),
        enabledMcpIds: z.array(z.string().min(1)).max(MAX_PROJECT_MCP_SERVERS),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const { project } = await requireProjectAccess(
        input.projectId,
        ctx.auth.userId,
        "OWNER",
      );

      const validated = await validateOwnerExtensions(
        project.userId,
        input.enabledSkills,
        input.enabledMcpIds,
      );
      if (!validated.ok) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: validated.error,
        });
      }

      const updated = await prisma.project.update({
        where: { id: project.id },
        data: {
          enabledSkills: validated.enabledSkills,
          enabledMcpIds: validated.enabledMcpIds,
        },
        select: {
          enabledSkills: true,
          enabledMcpIds: true,
        },
      });

      return updated;
    }),
});
