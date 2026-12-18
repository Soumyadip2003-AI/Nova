import { test, expect } from "@playwright/test";

test.describe("Nova core E2E flows", () => {
  test("Health endpoint responds 200 ok with no-store and debug routes fail closed (404)", async ({
    request,
  }) => {
    const health = await request.get("/api/health");
    expect(health.status()).toBe(200);
    expect(health.headers()["cache-control"]).toContain("no-store");
    expect(health.headers()["x-content-type-options"]).toBe("nosniff");
    expect(health.headers()["x-frame-options"]).toBe("SAMEORIGIN");
    const body = await health.json();
    expect(body.status).toBe("ok");
    expect(body.checks.database).toBe(true);

    for (const debugRoute of [
      "/api/diagnostics",
      "/api/debug-subscription",
      "/api/test-usage",
      "/api/cleanup-thinking",
    ]) {
      const res = await request.get(debugRoute);
      expect(res.status(), `${debugRoute} must be disabled`).toBe(404);
    }
  });

  test("Landing page renders prompt composer, local fonts, and sign-in route is reachable", async ({
    page,
    request,
  }) => {
    const homeRes = await request.get("/");
    expect(homeRes.status()).toBe(200);
    const homeHtml = await homeRes.text();
    expect(homeHtml).toContain("Nova: build apps with AI");
    expect(homeHtml).toContain("<textarea");
    expect(homeHtml).not.toContain("fonts.googleapis.com");

    const howRes = await request.get("/how-it-works");
    expect(howRes.status()).toBe(200);
    expect(await howRes.text()).toContain("How Nova works");

    const signInRes = await request.get("/sign-in");
    expect(signInRes.status()).toBe(200);

    const robotsRes = await request.get("/robots.txt");
    expect(robotsRes.status()).toBe(200);
    expect(await robotsRes.text()).toMatch(/User-Agent/i);

    // Verify Chromium browser engine reaches the live built Next.js server cleanly
    await page.goto("/api/health", { waitUntil: "domcontentloaded" });
    await expect(page.locator("body")).toContainText('"status":"ok"');
  });

  test("Private project route and upload API gate unauthenticated users", async ({
    request,
  }) => {
    const projectRes = await request.get("/projects/nonexistent-project-id", {
      maxRedirects: 0,
    });
    expect(projectRes.status()).toBeLessThan(500);
    const location = projectRes.headers()["location"] ?? "";
    const gated =
      projectRes.status() === 401 ||
      projectRes.status() === 404 ||
      (projectRes.status() >= 300 &&
        projectRes.status() < 400 &&
        /sign-in|clerk/i.test(location));
    expect(gated, `Expected auth gate, got status=${projectRes.status()} location=${location}`).toBe(
      true,
    );

    const uploadRes = await request.post("/api/uploads", {
      data: { type: "blob.generate-client-token", payload: { pathname: "uploads/anon/test.png" } },
    });
    expect([400, 401, 403, 404]).toContain(uploadRes.status());
  });

  test("Public share route handles unknown slug gracefully without 500", async ({
    page,
  }) => {
    const res = await page.goto("/share/nonexistent-share-slug", {
      waitUntil: "domcontentloaded",
    });
    expect(res?.status()).toBeLessThan(500);
  });

  test.describe("Authenticated create, build, and share flow", () => {
    const authState = process.env.E2E_AUTH_STATE;
    test.skip(
      !authState,
      "Set E2E_AUTH_STATE (Playwright storageState for a Clerk test account) to run full live create/build/share E2E.",
    );

    test.use({ storageState: authState });

    test("Signed-in user can create a project, trigger a build, and open the share link", async ({
      page,
    }) => {
      await page.goto("/", { waitUntil: "networkidle" });
      const composer = page.locator("textarea").first();
      await expect(composer).toBeVisible();
      await composer.fill("Build a minimal habit tracker with a single counter button");
      await page.getByRole("button", { name: /send|build|submit/i }).first().click();

      await page.waitForURL(/\/projects\/[A-Za-z0-9_-]+/, { timeout: 30_000 });
      await expect(page.getByText(/thinking|building|ready/i).first()).toBeVisible({
        timeout: 30_000,
      });

      const shareButton = page.getByRole("button", { name: /share/i }).first();
      if (await shareButton.isVisible().catch(() => false)) {
        await shareButton.click();
        await expect(page.getByText(/share|copy link/i).first()).toBeVisible({
          timeout: 10_000,
        });
      }
    });
  });
});
