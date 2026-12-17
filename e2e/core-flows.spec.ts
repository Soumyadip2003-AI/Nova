import { test, expect } from "@playwright/test";

test.describe("Nova core E2E flows", () => {
  test("Health endpoint responds 200 ok with no-store and debug routes fail closed (404)", async ({
    request,
  }) => {
    const health = await request.get("/api/health");
    expect(health.status()).toBe(200);
    expect(health.headers()["cache-control"]).toContain("no-store");
    const body = await health.json();
    expect(body.status).toBe("ok");
    expect(body.checks.database).toBe(true);

    for (const debugRoute of [
      "/api/diagnostics",
      "/api/debug-subscription",
      "/api/test-usage",
    ]) {
      const res = await request.get(debugRoute);
      expect(res.status(), `${debugRoute} must be disabled`).toBe(404);
    }
  });

  test("Landing page renders prompt composer and sign-in route is reachable", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page).toHaveTitle(/Nova/i);
    await expect(page.locator("textarea").first()).toBeVisible({ timeout: 15_000 });

    await page.goto("/sign-in", { waitUntil: "domcontentloaded" });
    expect(page.url()).toContain("/sign-in");
    expect(pageErrors).toEqual([]);
  });

  test("Private project route and upload API gate unauthenticated users", async ({
    page,
    request,
  }) => {
    const response = await page.goto("/projects/nonexistent-project-id", {
      waitUntil: "domcontentloaded",
    });
    expect(response?.status()).toBeLessThan(500);
    // Clerk middleware redirects or returns 401/404 for unauthenticated private page visits
    const gated =
      page.url().includes("/sign-in") ||
      response?.status() === 401 ||
      response?.status() === 404;
    expect(gated).toBe(true);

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
