import test from "node:test";
import assert from "node:assert/strict";
import { TRPCError } from "@trpc/server";
import { loadTs } from "./helpers/load-ts.mjs";

test("Project access enforces OWNER > EDITOR > VIEWER hierarchy and rejects non-members", async () => {
  const projects = new Map([
    [
      "proj-1",
      {
        id: "proj-1",
        name: "Nova App",
        userId: "owner-1",
        members: [
          { userId: "editor-1", role: "EDITOR" },
          { userId: "viewer-1", role: "VIEWER" },
        ],
      },
    ],
  ]);

  const access = loadTs("src/lib/project-access.ts", {
    "@trpc/server": { TRPCError },
    "@/lib/db": {
      prisma: {
        project: {
          findUnique: async ({ where, include }) => {
            const p = projects.get(where.id);
            if (!p) return null;
            const userId = include?.members?.where?.userId;
            return {
              ...p,
              members: p.members.filter((m) => m.userId === userId),
            };
          },
        },
        fragment: {
          findUnique: async ({ where }) =>
            where.id === "frag-1"
              ? { id: "frag-1", message: { projectId: "proj-1" } }
              : null,
        },
      },
    },
  });

  assert.equal((await access.requireProjectAccess("proj-1", "owner-1", "OWNER")).role, "OWNER");
  assert.equal((await access.requireProjectAccess("proj-1", "editor-1", "EDITOR")).role, "EDITOR");
  assert.equal((await access.requireProjectAccess("proj-1", "viewer-1", "VIEWER")).role, "VIEWER");

  // Viewer cannot edit or own
  await assert.rejects(
    () => access.requireProjectAccess("proj-1", "viewer-1", "EDITOR"),
    (err) => err instanceof TRPCError && err.code === "NOT_FOUND",
  );
  // Editor cannot perform owner-only actions
  await assert.rejects(
    () => access.requireProjectAccess("proj-1", "editor-1", "OWNER"),
    (err) => err instanceof TRPCError && err.code === "NOT_FOUND",
  );
  // Outsider has no access at all
  await assert.rejects(
    () => access.requireProjectAccess("proj-1", "outsider-9", "VIEWER"),
    (err) => err instanceof TRPCError && err.code === "NOT_FOUND",
  );
  // Fragment access delegates to project access
  await assert.rejects(
    () => access.requireFragmentAccess("frag-1", "outsider-9", "VIEWER"),
    (err) => err instanceof TRPCError && err.code === "NOT_FOUND",
  );
  const frag = await access.requireFragmentAccess("frag-1", "editor-1", "EDITOR");
  assert.equal(frag.projectId, "proj-1");
  assert.equal(frag.role, "EDITOR");
});

test("Debug route guard fails closed in production, preview, and default development", () => {
  const { isDebugRouteEnabled } = loadTs("src/lib/debug-guard.ts");

  assert.equal(isDebugRouteEnabled({ NODE_ENV: "production", NOVA_ENABLE_DEBUG_ROUTES: "true" }), false);
  assert.equal(isDebugRouteEnabled({ NODE_ENV: "development", VERCEL_ENV: "production", NOVA_ENABLE_DEBUG_ROUTES: "true" }), false);
  assert.equal(isDebugRouteEnabled({ NODE_ENV: "development", VERCEL_ENV: "preview", NOVA_ENABLE_DEBUG_ROUTES: "true" }), false);
  assert.equal(isDebugRouteEnabled({ NODE_ENV: "development" }), false);
  assert.equal(isDebugRouteEnabled({ NODE_ENV: "development", NOVA_ENABLE_DEBUG_ROUTES: "true" }), true);
});
