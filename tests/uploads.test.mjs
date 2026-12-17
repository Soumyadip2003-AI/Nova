import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./helpers/load-ts.mjs";

const attachments = loadTs("src/lib/attachments.ts");

test("Attachment validation enforces user ownership prefix, plan byte/count limits, and Pro recording gate", () => {
  const uid = "user_abc";
  const prefix = attachments.uploadPrefix(uid);

  // Valid free image attachment
  assert.equal(
    attachments.attachmentProblem(
      [{ kind: "file", pathname: `${prefix}mockup.png`, name: "mockup.png", contentType: "image/png", size: 1024 }],
      uid,
      "FREE",
    ),
    null,
  );

  // Another user's file path is rejected
  assert.match(
    attachments.attachmentProblem(
      [{ kind: "file", pathname: "uploads/other_user/stolen.png", name: "stolen.png", contentType: "image/png", size: 100 }],
      uid,
      "PRO",
    ) ?? "",
    /does not belong to you/,
  );

  // Free plan rejects files > 10 MB
  assert.match(
    attachments.attachmentProblem(
      [{ kind: "file", pathname: `${prefix}huge.png`, name: "huge.png", contentType: "image/png", size: 11 * 1024 * 1024 }],
      uid,
      "FREE",
    ) ?? "",
    /up to 10 MB/,
  );

  // Free plan rejects screen recording frames
  assert.match(
    attachments.attachmentProblem(
      [{ kind: "file", pathname: `${prefix}f1.png`, name: "f1.png", contentType: "image/png", size: 500, from: "demo.mp4" }],
      uid,
      "FREE",
    ) ?? "",
    /Pro feature/,
  );

  // Pro plan allows recording frames within limit
  assert.equal(
    attachments.attachmentProblem(
      [{ kind: "file", pathname: `${prefix}f1.png`, name: "f1.png", contentType: "image/png", size: 500, from: "demo.mp4" }],
      uid,
      "PRO",
    ),
    null,
  );
});

test("Link attachment URL validation blocks localhost, credentials, ports, and internal domains", () => {
  assert.equal(attachments.isFetchableUrl("https://example.com/design"), true);
  assert.equal(attachments.isFetchableUrl("http://localhost/admin"), false);
  assert.equal(attachments.isFetchableUrl("http://service.internal/secret"), false);
  assert.equal(attachments.isFetchableUrl("https://user:pass@example.com/"), false);
  assert.equal(attachments.isFetchableUrl("https://example.com:8443/api"), false);
  assert.equal(attachments.isFetchableUrl("file:///etc/passwd"), false);
});

test("Upload token route refuses unauthenticated callers and path traversal", async () => {
  let capturedHook;
  const makeRoute = (userId) =>
    loadTs("src/app/api/uploads/route.ts", {
      "next/server": {
        NextResponse: {
          json: (body, init = {}) => ({ status: init.status ?? 200, body }),
        },
      },
      "@clerk/nextjs/server": { auth: async () => ({ userId }) },
      "@vercel/blob/client": {
        handleUpload: async ({ onBeforeGenerateToken }) => {
          capturedHook = onBeforeGenerateToken;
          return { ok: true };
        },
      },
      "@/lib/attachments": attachments,
      "@/lib/usage": { getUsageStatusForUser: async () => ({ plan: "FREE" }) },
    });

  const anonRoute = makeRoute(null);
  await anonRoute.POST({ json: async () => ({}) });
  await assert.rejects(() => capturedHook("uploads/user_1/a.png"), /Sign in to upload/);

  const authedRoute = makeRoute("user_1");
  await authedRoute.POST({ json: async () => ({}) });
  await assert.rejects(() => capturedHook("uploads/user_1/../user_2/a.png"), /Invalid upload path/);
  await assert.rejects(() => capturedHook("uploads/user_2/a.png"), /Invalid upload path/);

  const tokenOpts = await capturedHook("uploads/user_1/mockup.png");
  assert.equal(tokenOpts.maximumSizeInBytes, attachments.PLAN_LIMITS.FREE.bytes);
  assert.equal(tokenOpts.addRandomSuffix, true);
});
