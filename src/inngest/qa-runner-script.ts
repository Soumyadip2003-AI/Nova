/**
 * Active Click-Through QA runner script & report parser for Nova's self-healing
 * sandbox verification. Writes no files to the workspace and requires no
 * sandbox template rebuild — reuses `/opt/nova-check/node_modules/playwright-core`
 * and `/opt/ms-playwright` already baked into the E2B Next.js template.
 */

export type QAIssueKind =
  | "console"
  | "network_5xx"
  | "interaction"
  | "form_submit"
  | "broken_image"
  | "layout_overflow";

export type QAIssue = {
  kind: QAIssueKind;
  text: string;
  location?: string;
  method?: string;
  status?: number;
};

export type ConsoleEntry = { text: string; location?: string };

const QA_ISSUE_KINDS = new Set<QAIssueKind>([
  "console",
  "network_5xx",
  "interaction",
  "form_submit",
  "broken_image",
  "layout_overflow",
]);

/**
 * Matches destructive or session-exiting button/action labels that automated QA
 * must never trigger during click-through testing.
 */
export const DESTRUCTIVE_LABEL_PATTERN =
  /\b(?:delete|remove|logout|log[\s-]+out|sign[\s-]*out|reset|destroy|clear[\s-]+all|purge|wipe|unsubscribe|deactivate|drop|cancel[\s-]+subscription)\b/i;

/** Returns true when a control label represents a destructive or auth-exit action. */
export function isDestructiveLabel(label: string): boolean {
  if (!label) return false;
  return DESTRUCTIVE_LABEL_PATTERN.test(label.replace(/_/g, " ").trim());
}

/** Console entries that are not the app's fault: dev-server chatter, missing icons, other sites' assets. */
export function isConsoleNoise({ text, location = "" }: ConsoleEntry): boolean {
  if (/\[HMR\]|\[Fast Refresh\]|webpack-hmr|WebSocket connection|Download the React DevTools|favicon/i.test(`${text} ${location}`)) {
    return true;
  }
  if (/Failed to load resource|net::ERR_/i.test(text)) {
    // A missing image or flaky external font host is not worth failing a build;
    // the app's own server answering 5xx is.
    const local = !location || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(location);
    return !local || !/status of 5\d\d/.test(text);
  }
  return false;
}

/**
 * Self-contained ESM script written to `/tmp/nova-qa-runner.mjs` in the E2B
 * sandbox and run against each static page route.
 */
export const QA_RUNNER_SCRIPT = `import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";

process.env.PLAYWRIGHT_BROWSERS_PATH ??= "/opt/ms-playwright";

const DESTRUCTIVE_RE = new RegExp(${JSON.stringify(DESTRUCTIVE_LABEL_PATTERN.source)}, ${JSON.stringify(DESTRUCTIVE_LABEL_PATTERN.flags)});

async function loadPlaywright() {
  const mjs = "/opt/nova-check/node_modules/playwright-core/index.mjs";
  if (existsSync(mjs)) {
    return await import(pathToFileURL(mjs).href);
  }
  try {
    const req = createRequire(import.meta.url);
    return req("playwright-core");
  } catch {
    try {
      const req = createRequire("/opt/nova-check/package.json");
      return req("playwright-core");
    } catch {
      return await import("playwright-core");
    }
  }
}

async function formatConsole(msg) {
  const args = await Promise.all(msg.args().map((a) => a.jsonValue().catch(() => String(a))));
  if (!args.length) return msg.text();
  const [first, ...rest] = args;
  const head = typeof first === "string"
    ? first.replace(/%[sdifoOc]/g, (t) => (t === "%c" ? (rest.shift(), "") : rest.length ? String(rest.shift()) : t))
    : JSON.stringify(first);
  return [head, ...rest.map((r) => (typeof r === "string" ? r : JSON.stringify(r)))].join(" ");
}

function cleanSnippet(raw) {
  return String(raw || "")
    .replace(/<script[\\s\\S]*?<\\/script>/gi, " ")
    .replace(/<style[\\s\\S]*?<\\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\\s+/g, " ")
    .trim()
    .slice(0, 200);
}

function inputFillValue(desc) {
  const t = String(desc.type || "text").toLowerCase();
  if (t === "email") return "qa@example.com";
  if (t === "url") return "https://example.com";
  if (t === "date") return "2026-12-12";
  if (t === "time") return "12:00";
  if (t === "tel") return "5550100";
  if (t === "number" || t === "range") {
    let val = 42;
    const min = desc.min !== "" && desc.min != null ? Number(desc.min) : NaN;
    const max = desc.max !== "" && desc.max != null ? Number(desc.max) : NaN;
    if (Number.isFinite(max) && val > max) val = max;
    if (Number.isFinite(min) && val < min) val = min;
    return String(val);
  }
  return "Nova QA Test";
}

const url = process.argv[2] ?? "http://localhost:3000";
let targetUrl;
try {
  targetUrl = new URL(url);
} catch {
  console.log(JSON.stringify({ skipped: "invalid target url" }));
  process.exit(0);
}
const targetOrigin = targetUrl.origin;

let browser;
try {
  const pw = await loadPlaywright();
  const chromium = pw.chromium ?? pw.default?.chromium;
  if (!chromium) throw new Error("playwright-core chromium export missing");
  browser = await chromium.launch({
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
  });
} catch (e) {
  console.log(JSON.stringify({ skipped: \`browser did not start: \${String(e?.message ?? e).slice(0, 200)}\` }));
  process.exit(0);
}

const issues = [];
const pending = [];
const seen5xx = new Set();
let phase = "load";
let activeActionLabel = "";
let sawPost2xx = false;

async function flushPending() {
  while (pending.length) {
    const batch = pending.splice(0, pending.length);
    await Promise.all(batch);
  }
}

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

  page.on("response", (res) => {
    const status = res.status();
    const resUrl = res.url();
    if (!resUrl.startsWith(targetOrigin)) return;
    const req = res.request();
    const method = req.method();
    let pathname = resUrl;
    try {
      pathname = new URL(resUrl).pathname;
    } catch {}

    if (phase === "form_submit" && method === "POST" && pathname.startsWith("/api/") && status >= 200 && status < 300) {
      sawPost2xx = true;
    }

    if (status >= 500) {
      seen5xx.add(resUrl);
      pending.push(
        res
          .text()
          .catch(() => "")
          .then((raw) => {
            const snippet = cleanSnippet(raw);
            issues.push({
              kind: "network_5xx",
              method,
              status,
              location: resUrl,
              text: \`\${method} \${pathname} returns HTTP \${status}\${snippet ? \`: \${snippet}\` : ""}\`,
            });
          }),
      );
    }
  });

  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const location = msg.location()?.url ?? "";
    const currentPhase = phase;
    const currentLabel = activeActionLabel;
    pending.push(
      formatConsole(msg)
        .catch(() => msg.text())
        .then((text) => {
          if (/Failed to load resource: the server responded with a status of 5\\d\\d/i.test(text) && seen5xx.has(location)) {
            return;
          }
          const cleanText = String(text || "").replace(/\\s+/g, " ").trim().slice(0, 600);
          if (!cleanText) return;
          if (currentPhase === "form_submit") {
            issues.push({ kind: "form_submit", text: \`Form submission error: \${cleanText}\`, location });
          } else if (currentPhase === "interaction") {
            issues.push({
              kind: "interaction",
              text: \`\${currentLabel ? \`Clicking "\${currentLabel}"\` : "Interaction"} logged console error: \${cleanText}\`,
              location,
            });
          } else {
            issues.push({ kind: "console", text: cleanText, location });
          }
        }),
    );
  });

  page.on("pageerror", (e) => {
    const cleanMsg = \`Uncaught \${e.name}: \${e.message}\`.replace(/\\s+/g, " ").trim().slice(0, 600);
    if (phase === "form_submit") {
      issues.push({ kind: "form_submit", text: \`Form submission threw \${cleanMsg}\`, location: url });
    } else if (phase === "interaction") {
      issues.push({
        kind: "interaction",
        text: \`\${activeActionLabel ? \`Clicking "\${activeActionLabel}"\` : "Interaction"} threw \${cleanMsg}\`,
        location: url,
      });
    } else {
      issues.push({ kind: "console", text: cleanMsg, location: "" });
    }
  });

  try {
    await page.goto(url, { waitUntil: "load", timeout: 30_000 });
  } catch (e) {
    console.log(JSON.stringify({ skipped: \`page did not load: \${String(e?.message ?? e).slice(0, 200)}\` }));
    await browser.close().catch(() => {});
    process.exit(0);
  }

  await page.waitForTimeout(2000);
  await flushPending();

  // Check visible local <img> assets for broken image state.
  const brokenImages = await page.evaluate((origin) => {
    const out = [];
    for (const img of Array.from(document.querySelectorAll("img"))) {
      const rawSrc = (img.getAttribute("src") || "").trim();
      const resolvedSrc = (img.currentSrc || img.src || "").trim();
      if (!rawSrc && !resolvedSrc) continue;
      if (rawSrc.startsWith("/_next/image")) {
        try {
          const inner = new URL(resolvedSrc, origin).searchParams.get("url") || "";
          if (/^https?:\\/\\//i.test(inner) && !inner.startsWith(origin + "/") && !inner.startsWith("http://localhost:3000/")) {
            continue;
          }
        } catch {}
      }
      const isLocal =
        (rawSrc.startsWith("/") && !rawSrc.startsWith("//")) ||
        resolvedSrc.startsWith(origin + "/") ||
        resolvedSrc.startsWith("http://localhost:3000/");
      if (!isLocal) continue;
      const style = getComputedStyle(img);
      if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity || "1") === 0) {
        continue;
      }
      if (img.getClientRects().length === 0) continue;
      if (img.complete && img.naturalWidth === 0) {
        out.push({
          src: rawSrc || resolvedSrc,
          alt: (img.getAttribute("alt") || "").trim().slice(0, 60),
        });
      }
    }
    return out.slice(0, 5);
  }, targetOrigin).catch(() => []);

  for (const img of brokenImages) {
    issues.push({
      kind: "broken_image",
      location: img.src,
      text: \`Broken local image: \${img.src}\${img.alt ? \` (alt="\${img.alt}")\` : ""}\`,
    });
  }

  // Interactive form test: find first visible safe form or standalone input + submit button.
  const formPlan = await page.evaluate(({ origin, reSource, reFlags }) => {
    const destructiveRe = new RegExp(reSource, reFlags);

    function isElemVisible(el) {
      if (!el) return false;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity || "1") === 0) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && el.getClientRects().length > 0;
    }

    function elemLabel(el) {
      return [
        el.innerText,
        el.textContent,
        el.getAttribute("aria-label"),
        el.getAttribute("title"),
        el.getAttribute("value"),
        el.getAttribute("name"),
        el.getAttribute("data-testid"),
      ]
        .filter(Boolean)
        .join(" ")
        .replace(/\\s+/g, " ")
        .trim();
    }

    function isExternalHref(rawHref) {
      if (!rawHref) return false;
      const trimmed = rawHref.trim();
      if (!trimmed || trimmed.startsWith("#")) return false;
      if (/^(mailto:|tel:|javascript:)/i.test(trimmed)) return true;
      try {
        return new URL(trimmed, location.href).origin !== origin;
      } catch {
        return true;
      }
    }

    function isSafeClickable(el) {
      if (!el || !isElemVisible(el)) return false;
      if (el.disabled || el.getAttribute("aria-disabled") === "true") return false;
      if (destructiveRe.test(elemLabel(el).replace(/_/g, " "))) return false;
      if (isExternalHref(el.getAttribute("href"))) return false;
      const parentAnchor = el.closest("a[href]");
      if (parentAnchor && isExternalHref(parentAnchor.getAttribute("href"))) return false;
      if (isExternalHref(el.getAttribute("formaction"))) return false;
      return true;
    }

    function fillableInputs(root) {
      const ignored = new Set(["hidden", "password", "checkbox", "radio", "submit", "button", "reset", "file", "image"]);
      return Array.from(root.querySelectorAll("input, textarea")).filter((el) => {
        if (!isElemVisible(el)) return false;
        if (el.disabled || el.readOnly) return false;
        if (el.tagName === "INPUT") {
          const type = (el.getAttribute("type") || "text").toLowerCase();
          if (ignored.has(type)) return false;
        }
        return true;
      });
    }

    const forms = Array.from(document.querySelectorAll("form"));
    for (let fIdx = 0; fIdx < forms.length; fIdx++) {
      const form = forms[fIdx];
      if (!isElemVisible(form)) continue;
      const action = form.getAttribute("action") || "";
      if (isExternalHref(action) || destructiveRe.test(action.replace(/_/g, " "))) continue;
      const inputs = fillableInputs(form);
      if (!inputs.length) continue;

      const explicitSubmits = Array.from(form.querySelectorAll('button[type="submit"], input[type="submit"], button:not([type])'));
      if (explicitSubmits.some((b) => isElemVisible(b) && destructiveRe.test(elemLabel(b).replace(/_/g, " ")))) {
        continue;
      }
      const allButtons = Array.from(form.querySelectorAll("button, input[type=submit]"));
      const submitBtn =
        explicitSubmits.find((b) => isSafeClickable(b)) ||
        allButtons.find((b) => isSafeClickable(b));
      if (!submitBtn) continue;

      form.setAttribute("data-nova-qa-form", "1");
      submitBtn.setAttribute("data-nova-qa-submit", "1");
      submitBtn.setAttribute("data-nova-qa-clicked", "1");
      const inputDescs = inputs.slice(0, 6).map((inp, idx) => {
        inp.setAttribute("data-nova-qa-input", String(idx));
        return {
          idx,
          type: inp.tagName === "TEXTAREA" ? "textarea" : (inp.getAttribute("type") || "text").toLowerCase(),
          min: inp.getAttribute("min") ?? "",
          max: inp.getAttribute("max") ?? "",
        };
      });
      return {
        inputs: inputDescs,
        submitLabel: elemLabel(submitBtn).slice(0, 80),
        hadForm: true,
        formIndex: fIdx,
      };
    }

    // Fallback: standalone input/textarea paired with nearest safe button.
    const standaloneInputs = fillableInputs(document);
    for (const firstInput of standaloneInputs) {
      let container = firstInput.parentElement;
      for (let depth = 0; depth < 4 && container && container !== document.body; depth++) {
        const buttons = Array.from(container.querySelectorAll("button")).filter((b) => isSafeClickable(b));
        if (buttons.length) {
          const preferred =
            buttons.find((b) => /add|submit|save|create|send|post|apply|search|filter|go|new|next/i.test(elemLabel(b))) ||
            buttons[0];
          const groupInputs = fillableInputs(container).slice(0, 6);
          preferred.setAttribute("data-nova-qa-submit", "1");
          preferred.setAttribute("data-nova-qa-clicked", "1");
          const inputDescs = groupInputs.map((inp, idx) => {
            inp.setAttribute("data-nova-qa-input", String(idx));
            return {
              idx,
              type: inp.tagName === "TEXTAREA" ? "textarea" : (inp.getAttribute("type") || "text").toLowerCase(),
              min: inp.getAttribute("min") ?? "",
              max: inp.getAttribute("max") ?? "",
            };
          });
          return {
            inputs: inputDescs,
            submitLabel: elemLabel(preferred).slice(0, 80),
            hadForm: false,
            formIndex: -1,
          };
        }
        container = container.parentElement;
      }
    }
    return null;
  }, {
    origin: targetOrigin,
    reSource: DESTRUCTIVE_RE.source,
    reFlags: DESTRUCTIVE_RE.flags,
  }).catch(() => null);

  if (formPlan) {
    phase = "form_submit";
    sawPost2xx = false;
    for (const desc of formPlan.inputs) {
      const val = inputFillValue(desc);
      await page.locator(\`[data-nova-qa-input="\${desc.idx}"]\`).first().fill(val, { timeout: 3000 }).catch(() => {});
    }
    const submitLoc = page.locator('[data-nova-qa-submit="1"]').first();
    await submitLoc.click({ timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(1500);
    await flushPending();

    if (sawPost2xx) {
      try {
        await page.reload({ waitUntil: "load", timeout: 20_000 });
        await page.waitForTimeout(1500);
        await flushPending();
        const bodyLen = await page.evaluate(() => (document.body?.innerText || "").trim().length).catch(() => 0);
        if (bodyLen === 0) {
          issues.push({
            kind: "form_submit",
            location: url,
            text: "Page rendered empty body after form submission and reload",
          });
        }
      } catch (reloadErr) {
        issues.push({
          kind: "form_submit",
          location: url,
          text: \`Page failed to reload after form submission: \${String(reloadErr?.message ?? reloadErr).slice(0, 200)}\`,
        });
      }
    }
    phase = "load";
  }

  // Return to target route if form submit navigated elsewhere.
  try {
    if (new URL(page.url()).pathname !== targetUrl.pathname) {
      await page.goto(url, { waitUntil: "load", timeout: 20_000 });
      await page.waitForTimeout(500);
      await flushPending();
    }
  } catch {}

  // Interactive button/tab test: click up to 3 safe visible buttons or tabs not already clicked.
  const buttonPlan = await page.evaluate(({ origin, reSource, reFlags, submittedFormIndex, submittedLabel }) => {
    const destructiveRe = new RegExp(reSource, reFlags);

    function isElemVisible(el) {
      if (!el) return false;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity || "1") === 0) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && el.getClientRects().length > 0;
    }

    function elemLabel(el) {
      return [
        el.innerText,
        el.textContent,
        el.getAttribute("aria-label"),
        el.getAttribute("title"),
        el.getAttribute("value"),
        el.getAttribute("name"),
        el.getAttribute("data-testid"),
      ]
        .filter(Boolean)
        .join(" ")
        .replace(/\\s+/g, " ")
        .trim();
    }

    function isExternalHref(rawHref) {
      if (!rawHref) return false;
      const trimmed = rawHref.trim();
      if (!trimmed || trimmed.startsWith("#")) return false;
      if (/^(mailto:|tel:|javascript:)/i.test(trimmed)) return true;
      try {
        return new URL(trimmed, location.href).origin !== origin;
      } catch {
        return true;
      }
    }

    const forms = Array.from(document.querySelectorAll("form"));
    const submittedForm = submittedFormIndex >= 0 ? forms[submittedFormIndex] ?? null : null;

    const chosen = [];
    const seenLabels = new Set();
    for (const el of Array.from(document.querySelectorAll('button, [role="tab"]'))) {
      if (chosen.length >= 3) break;
      if (!isElemVisible(el)) continue;
      if (el.disabled || el.getAttribute("aria-disabled") === "true") continue;
      if (el.getAttribute("data-nova-qa-clicked") === "1") continue;

      const parentForm = el.closest("form");
      if (parentForm && (parentForm.getAttribute("data-nova-qa-form") === "1" || parentForm === submittedForm)) {
        const btnType = (el.getAttribute("type") || "").toLowerCase();
        if (btnType === "submit" || (!btnType && el.tagName === "BUTTON")) continue;
      }

      const label = elemLabel(el);
      if (submittedLabel && label === submittedLabel && parentForm) continue;
      if (destructiveRe.test(label.replace(/_/g, " "))) continue;
      if (isExternalHref(el.getAttribute("href"))) continue;
      const parentAnchor = el.closest("a[href]");
      if (parentAnchor && isExternalHref(parentAnchor.getAttribute("href"))) continue;
      if (isExternalHref(el.getAttribute("formaction"))) continue;

      const dedupKey = \`\${el.tagName}:\${label}\`;
      if (label && seenLabels.has(dedupKey)) continue;
      if (label) seenLabels.add(dedupKey);

      const idx = chosen.length;
      el.setAttribute("data-nova-qa-btn", String(idx));
      chosen.push({ idx, label: label.slice(0, 60) || el.tagName.toLowerCase() });
    }
    return chosen;
  }, {
    origin: targetOrigin,
    reSource: DESTRUCTIVE_RE.source,
    reFlags: DESTRUCTIVE_RE.flags,
    submittedFormIndex: formPlan?.hadForm ? formPlan.formIndex : -1,
    submittedLabel: formPlan?.submitLabel ?? "",
  }).catch(() => []);

  for (const item of buttonPlan) {
    const btn = page.locator(\`[data-nova-qa-btn="\${item.idx}"]\`).first();
    const okToClick =
      (await btn.isVisible().catch(() => false)) &&
      (await btn.isEnabled().catch(() => false));
    if (!okToClick) continue;

    phase = "interaction";
    activeActionLabel = item.label;
    await btn.click({ timeout: 2500 }).catch(() => {});
    await page.waitForTimeout(400);
    await flushPending();
    activeActionLabel = "";
    phase = "load";
  }

  // Ensure mobile pass inspects the target route.
  try {
    if (new URL(page.url()).pathname !== targetUrl.pathname) {
      await page.goto(url, { waitUntil: "load", timeout: 20_000 });
      await page.waitForTimeout(500);
      await flushPending();
    }
  } catch {}

  // Mobile pass (390x844): detect horizontal overflow.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(500);
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  })).catch(() => null);

  if (overflow && overflow.scrollWidth > overflow.innerWidth + 4) {
    issues.push({
      kind: "layout_overflow",
      location: url,
      text: \`Horizontal overflow on \${overflow.innerWidth}px mobile viewport (scrollWidth \${overflow.scrollWidth}px > \${overflow.innerWidth}px)\`,
    });
  }

  await flushPending();
  const bounded = issues.slice(0, 12).map((item) => ({
    ...item,
    text: String(item.text || "").slice(0, 800),
    ...(item.location ? { location: String(item.location).slice(0, 300) } : {}),
  }));
  console.log(JSON.stringify({ ok: bounded.length === 0, issues: bounded }));
} finally {
  await browser.close().catch(() => {});
}
`;

function extractUrlPath(location?: string): string {
  if (!location) return "";
  const trimmed = location.trim();
  if (trimmed.startsWith("/")) return trimmed.split("?")[0];
  try {
    return new URL(trimmed).pathname;
  } catch {
    return "";
  }
}

function formatQaIssue(issue: QAIssue, route: string): string {
  const cleanText = issue.text.replace(/\s+/g, " ").trim().slice(0, 600);
  if (!cleanText) return "";
  const target = route === "/" ? "home page (/)" : route;

  switch (issue.kind) {
    case "console":
      return `[QA console on ${target}] ${cleanText}`;
    case "network_5xx": {
      const method = issue.method?.toUpperCase();
      const apiPath = extractUrlPath(issue.location);
      const hasApiSummary = Boolean(method && apiPath && cleanText.includes(`${method} ${apiPath}`));
      const prefix =
        method && apiPath && !hasApiSummary
          ? `${method} ${apiPath}${issue.status ? ` returns HTTP ${issue.status}` : ""}: `
          : "";
      return `[QA network_5xx on ${target}] ${prefix}${cleanText}`;
    }
    case "interaction":
      return `[QA interaction on ${target}] ${cleanText}`;
    case "form_submit":
      return `[QA form_submit on ${target}] ${cleanText}`;
    case "broken_image": {
      const loc = issue.location && !cleanText.includes(issue.location) ? ` (${issue.location})` : "";
      return `[QA broken_image on ${target}] ${cleanText}${loc}`;
    }
    case "layout_overflow":
      return `[QA layout_overflow on ${target}] ${cleanText}`;
  }
}

/**
 * Parses the last JSON line from QA runner (or legacy check-console.mjs) stdout.
 * Supports `{ ok, issues: QAIssue[] }`, legacy `[ConsoleEntry]`, and `{"skipped": ...}`.
 * Filters console noise, deduplicates, and caps at 6 actionable problem lines.
 */
export function parseQaReport(stdout: string, route = "/"): string[] {
  const line = stdout
    .trim()
    .split("\n")
    .reverse()
    .find((l) => /^[[{]/.test(l.trim()));
  if (!line) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(line.trim());
  } catch {
    return [];
  }

  let rawIssues: QAIssue[];
  if (Array.isArray(parsed)) {
    rawIssues = (parsed as ConsoleEntry[])
      .filter((e) => e && typeof e.text === "string")
      .map((e) => ({ kind: "console" as const, text: e.text, location: e.location }));
  } else if (parsed && typeof parsed === "object") {
    const obj = parsed as { skipped?: unknown; issues?: unknown };
    if (obj.skipped !== undefined) return [];
    if (!Array.isArray(obj.issues)) return [];
    rawIssues = (obj.issues as Array<Partial<QAIssue>>)
      .filter((i): i is QAIssue => Boolean(i && typeof i.text === "string" && i.kind && QA_ISSUE_KINDS.has(i.kind)));
  } else {
    return [];
  }

  const seen = new Set<string>();
  const out: string[] = [];
  for (const issue of rawIssues) {
    if (
      (issue.kind === "console" || issue.kind === "interaction" || issue.kind === "form_submit") &&
      isConsoleNoise({ text: issue.text, location: issue.location })
    ) {
      continue;
    }
    const formatted = formatQaIssue(issue, route);
    if (!formatted || seen.has(formatted)) continue;
    seen.add(formatted);
    out.push(formatted);
    if (out.length >= 6) break;
  }
  return out;
}
