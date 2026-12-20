import { getSandbox } from "./utils";
import { DEV_SERVER_LOG, ensureDevServer } from "@/lib/project-files";
import {
  isConsoleNoise,
  parseQaReport,
  QA_RUNNER_SCRIPT,
  type ConsoleEntry,
} from "./qa-runner-script";

/* Self-healing check: after the agent writes code, Nova verifies it the way a
   developer would before handing it over, and feeds any problems back to the
   agent to fix. Two checks:
   1. TypeScript: `tsc --noEmit`, keeping only errors in files the agent wrote,
      so a template's own warnings never send it chasing code it did not touch.
   2. The running app: the preview's home page must load without a server error
      or a Next.js compile/runtime error page.
   A third check, browserCheck, loads the page in a real browser (see below). */

export type VerifyResult = { ok: boolean; problems: string[] };

const MAX_REPORT = 5000;
const ERROR_PAGE =
  /Failed to compile|Build Error|Turbopack Error|Unhandled Runtime Error|Module not found|Can't resolve|Parsing ecmascript source code failed|SyntaxError|ReferenceError|TypeError:|Error: Event handlers cannot be passed|is not a function|Hydration failed|NEXT_HTTP_ERROR_FALLBACK/;

/** Strip terminal ANSI escape sequences from Next.js/Turbopack logs. */
export function stripAnsi(text: string): string {
  return text.replace(/\u001b\[[0-9;]*[a-zA-Z]/g, "");
}

function isUserOwnedFile(file: string): boolean {
  const clean = file.replace(/^\.?\//, "");
  if (clean.startsWith("node_modules/") || clean.includes("/node_modules/")) return false;
  if (/^(?:src\/)?components\/ui\//.test(clean)) return false;
  return /^(?:src\/)?(?:app|lib|components)\//.test(clean);
}

/** tsc output lines (with their indented continuations) that mention a changed or user-owned file. */
export function typeErrorsFor(tscOutput: string, changed: string[]): string[] {
  const wanted = changed.map((p) => p.replace(/^\.?\//, ""));
  const out: string[] = [];
  let keep = false;
  for (const line of tscOutput.split("\n")) {
    const fileMatch = line.match(/^([\w./@-]+\.(?:tsx?|jsx?))\(\d+,\d+\): error TS\d+/);
    if (fileMatch) {
      const file = fileMatch[1].replace(/^\.?\//, "");
      keep =
        wanted.some((f) => file === f || file.endsWith(`/${f}`)) ||
        isUserOwnedFile(file);
      if (keep) out.push(line.trim());
    } else if (keep && /^\s+/.test(line) && line.trim()) {
      out[out.length - 1] += ` ${line.trim()}`;
    }
  }
  return out;
}

/** The page check: a server error, or a Next.js error page in the HTML. */
export function pageProblem(status: number, html: string, route = "/"): string | null {
  const target = route === "/" ? "the app's home page" : `page ${route}`;
  if (status === 0) return `${target[0].toUpperCase()}${target.slice(1)} did not respond.`;
  // A server render error's message is only in the page's data payload on a
  // 500, where the error-page pattern below finds nothing.
  const rsc = status >= 500 ? renderError(html) : "";
  const m = html.match(ERROR_PAGE);
  // The error page names the file, line and cause; pass that on so a repair
  // knows where to look instead of only "HTTP 500".
  const detail = rsc || (m && m.index !== undefined ? errorDetail(html, m.index) : "");
  const label = `${target[0].toUpperCase()}${target.slice(1)}`;
  if (status >= 500) return `${label} returns HTTP ${status}${detail ? `: ${detail}` : m ? ` (${m[0]})` : ""}.`;
  return m ? `${label} shows an error: ${detail || m[0]}.` : null;
}

/**
 * The message of a server render or Turbopack error from the payload Next.js
 * embeds in the page, e.g. f:E{"digest":"…","name":"Error","message":"..."}
 * (escaped or unescaped). Without it a repair was told only "HTTP 500".
 */
export function renderError(html: string): string {
  const cleanHtml = stripAnsi(html);
  const escaped = cleanHtml.match(/\\"name\\":\\"(\w*Error)\\",\\"message\\":\\"([\s\S]{1,1500}?)\\",\\"/);
  const plain = !escaped
    ? cleanHtml.match(/"name"\s*:\s*"(\w*Error)"\s*,\s*"message"\s*:\s*"([\s\S]{1,1500}?)"/)
    : null;
  const m = escaped ?? plain;
  if (!m) return "";
  return `${m[1]}: ${m[2]}`
    .replace(/\\+n/g, " ")
    .replace(/\\+u003c/gi, "<")
    .replace(/\\+u003e/gi, ">")
    .replace(/\\+"/g, '"')
    .replace(/\\+/g, "")
    .replace(/\^{3,}/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 600);
}

/** Readable text around an error found in the page's HTML. */
function errorDetail(html: string, index: number): string {
  return stripAnsi(html.slice(Math.max(0, index - 120), index + 1400))
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\\n/g, " ")
    .replace(/&[a-z]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
}

/** Extract recent error lines from the Next.js dev server log for 5xx diagnostics. */
export function extractServerLogErrors(logText: string): string {
  const lines = stripAnsi(logText)
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);
  const errIdx = lines.findLastIndex((l) =>
    /Error:|TypeError:|ReferenceError:|SyntaxError:|Module not found|Can't resolve|Failed to compile|⨯|Unhandled/i.test(l),
  );
  if (errIdx === -1) return "";
  return lines
    .slice(Math.max(0, errIdx - 2), Math.min(lines.length, errIdx + 12))
    .join(" | ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 600);
}

export async function verifySandbox(sandboxId: string, changed: string[]): Promise<VerifyResult> {
  const started = Date.now();
  const sandbox = await getSandbox(sandboxId);
  const run = async (cmd: string, timeoutMs: number) => {
    try {
      const r = await sandbox.commands.run(cmd, { timeoutMs });
      return `${r.stdout}\n${r.stderr}`;
    } catch (e) {
      // A non-zero exit throws, but its output is exactly what we want.
      const err = e as { stdout?: string; stderr?: string; message?: string };
      return `${err.stdout ?? ""}\n${err.stderr ?? err.message ?? ""}`;
    }
  };

  // Filter out files that were deleted via terminal (e.g. removing a duplicate lib/db.ts)
  // concurrently so stale paths never cause phantom failures or add serial latency.
  const checked = await Promise.all(
    changed.map(async (file) => {
      const clean = file.replace(/^\.?\//, "");
      try {
        await sandbox.files.read(clean);
        return clean;
      } catch {
        return null;
      }
    }),
  );
  const existingChanged = checked.filter((f): f is string => f !== null);
  const activeFiles = existingChanged.length ? existingChanged : changed;

  const problems: string[] = [];
  const dupDb = duplicateDbProblem(activeFiles);
  if (dupDb) problems.push(dupDb);

  const codeFiles = activeFiles.filter((f) => /\.(tsx?|jsx?)$/.test(f));
  // Run TypeScript check and dev server readiness concurrently to save 4-10s per build.
  const [tscOutput, server] = await Promise.all([
    codeFiles.length
      ? run(
          "NODE_OPTIONS=--max-old-space-size=768 npx tsc --noEmit --pretty false -p . 2>&1 | head -300",
          90_000,
        )
      : Promise.resolve(""),
    ensureDevServer(sandbox, 40_000),
  ]);
  if (codeFiles.length && tscOutput) {
    problems.push(...typeErrorsFor(tscOutput, codeFiles).slice(0, 20));
  }

  if (server === "down") {
    const log = await run(`tail -c 2000 ${DEV_SERVER_LOG} 2>/dev/null || true`, 10_000);
    problems.push(`The app's server does not start. Its last output: ${stripAnsi(log).replace(/\s+/g, " ").trim().slice(-900) || "(none)"}`);
    return { ok: false, problems };
  }

  let sawServerFailure = false;
  // Check the home page and every static app/**/page.tsx route the agent wrote.
  const routes = pageRoutesFor(activeFiles);
  for (let i = 0; i < routes.length; i++) {
    if (Date.now() - started > 180_000) break;
    const route = routes[i];
    const url = `http://localhost:3000${route === "/" ? "" : route}`;
    const waitPrefix = i === 0 ? "sleep 2; " : "";
    const page = await run(
      `${waitPrefix}curl -s -m 40 -o /tmp/nova-page.html -w '%{http_code}' ${url} || true; echo; head -c 150000 /tmp/nova-page.html 2>/dev/null`,
      50_000,
    );
    const [statusLine = "", ...rest] = page.trimStart().split("\n");
    const status = Number(statusLine.trim()) || 0;
    const pageIssue = pageProblem(status, rest.join("\n"), route);
    if (pageIssue) {
      if (status === 0 || status >= 500) sawServerFailure = true;
      problems.push(pageIssue);
    }
  }

  // Full-stack apps: check up to 4 static API routes concurrently (405 for POST-only routes is fine).
  if (Date.now() - started <= 220_000) {
    const apiRoutes = apiRoutesFor(activeFiles).slice(0, 4);
    const apiIssues = await Promise.all(
      apiRoutes.map(async (route, idx) => {
        const tmpFile = `/tmp/nova-api-${idx}.txt`;
        const out = await run(
          `curl -s -m 15 -o ${tmpFile} -w '%{http_code}' http://localhost:3000${route} || true; echo; head -c 400 ${tmpFile} 2>/dev/null`,
          20_000,
        );
        const [code = "", ...body] = out.trimStart().split("\n");
        const status = Number(code.trim()) || 0;
        if (status === 0 || status >= 500) {
          return `GET ${route} ${status ? `returns HTTP ${status}` : "did not respond"}${body.join(" ").trim() ? `: ${stripAnsi(body.join(" ")).replace(/\s+/g, " ").trim().slice(0, 300)}` : ""}`;
        }
        return null;
      }),
    );
    for (const issue of apiIssues) {
      if (issue) {
        sawServerFailure = true;
        problems.push(issue);
      }
    }
  }

  // Attach real server stderr/stack lines when a 5xx happened so the repair agent
  // never has to guess blindly from a bare "HTTP 500".
  if (sawServerFailure) {
    const rawLog = await run(`tail -c 3500 ${DEV_SERVER_LOG} 2>/dev/null || true`, 8_000);
    const serverTrace = extractServerLogErrors(rawLog);
    if (serverTrace) {
      problems.push(`Server log trace: ${serverTrace}`);
    }
  }

  return { ok: problems.length === 0, problems };
}

/* 3. The browser: active click-through QA across static routes. Headless
   Chromium catches hydration mismatches, runtime console errors, broken local
   assets, interactive click/form failures, POST->reload persistence issues,
   and mobile horizontal overflow. Uses playwright-core baked into /opt/nova-check
   in the sandbox template without modifying workspace files. */

const BROWSER_CHECK = "/opt/nova-check/check-console.mjs";
const QA_RUNNER_PATH = "/tmp/nova-qa-runner.mjs";

/** Problems from the browser check's output; an empty list when it found nothing or could not run. */
export function consoleProblems(output: string, route = "/"): string[] {
  const line = output.trim().split("\n").reverse().find((l) => /^[[{]/.test(l.trim()));
  let parsed: unknown;
  try {
    parsed = line ? JSON.parse(line) : null;
  } catch {
    parsed = null;
  }
  // Skipped, or no usable output (the browser timed out or crashed): a
  // problem with the check is never reported as a problem in the user's app.
  if (!Array.isArray(parsed)) return [];
  const seen = new Set<string>();
  const target = route === "/" ? "the home page" : route;
  return (parsed as ConsoleEntry[])
    .filter((e) => e && typeof e.text === "string" && !isConsoleNoise(e))
    .map((e) => e.text.replace(/\s+/g, " ").trim().slice(0, 600))
    .filter((t) => t && !seen.has(t) && seen.add(t))
    .slice(0, 4)
    .map((t) => `The browser console shows an error when ${target} loads: ${t}`);
}

/** Static page URL paths among changed files, always starting with "/" (dynamic [id] routes skipped). */
export function pageRoutesFor(changed: string[]): string[] {
  const routes = new Set<string>(["/"]);
  for (const raw of changed) {
    const clean = raw.replace(/^\.?\//, "");
    const m = clean.match(/^(?:src\/)?app\/(.*?)\/?page\.(?:tsx|jsx|ts|js)$/);
    if (!m) continue;
    const segments = m[1]
      .split("/")
      .filter((seg) => seg && !(seg.startsWith("(") && seg.endsWith(")")));
    if (segments.some((seg) => seg.includes("[") || seg.startsWith("@"))) continue;
    routes.add(segments.length ? `/${segments.join("/")}` : "/");
  }
  return [...routes].slice(0, 4);
}

/** Detects duplicate SQLite/database helper modules (e.g. lib/db.ts + src/lib/db.ts). */
export function duplicateDbProblem(changed: string[]): string | null {
  const dbFiles = [...new Set(changed.map((f) => f.replace(/^\.?\//, "")))]
    .filter((f) => /^(?:src\/|app\/)?(?:lib\/)?(?:db|database)\.(?:ts|js)$/.test(f));
  if (dbFiles.length <= 1) return null;
  return `Duplicate database modules found (${dbFiles.join(", ")}). Keep a single database helper at lib/db.ts, update all imports to "@/lib/db", and remove the duplicate file(s).`;
}

export async function browserCheck(sandboxId: string, changed: string[] = []): Promise<string[]> {
  const started = Date.now();
  const sandbox = await getSandbox(sandboxId);
  const routes = pageRoutesFor(changed);
  const allProblems: string[] = [];

  let runnerReady = false;
  try {
    await sandbox.files.write(QA_RUNNER_PATH, QA_RUNNER_SCRIPT);
    runnerReady = true;
  } catch (e) {
    console.warn("Could not write QA runner script to sandbox:", e);
  }

  for (const route of routes) {
    // Stay well inside the step's 300s limit across multiple routes.
    if (allProblems.length >= 6 || Date.now() - started > 150_000) break;
    try {
      const url = `http://localhost:3000${route === "/" ? "" : route}`;
      const qaCmd = runnerReady
        ? `if [ -d /opt/nova-check/node_modules/playwright-core ]; then timeout 45 env NODE_PATH=/opt/nova-check/node_modules PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright node ${QA_RUNNER_PATH} '${url}' 2>&1 | tail -c 20000; elif [ -f ${BROWSER_CHECK} ]; then timeout 45 node ${BROWSER_CHECK} '${url}' 2>&1 | tail -c 20000; else echo '{"skipped":"no browser in this sandbox"}'; fi`
        : `test -f ${BROWSER_CHECK} || { echo '{"skipped":"no browser in this sandbox"}'; exit 0; }; timeout 45 node ${BROWSER_CHECK} '${url}' 2>&1 | tail -c 20000`;
      const r = await sandbox.commands.run(qaCmd, { timeoutMs: 60_000 });
      const problems = parseQaReport(r.stdout, route);
      const lastJson = r.stdout.trim().split("\n").reverse().find((l) => /^[[{]/.test(l.trim()));
      if (!problems.length && (!lastJson || /"skipped"\s*:/.test(lastJson))) {
        console.warn(`Browser check skipped for ${route}:`, r.stdout.slice(-300));
        // If Chromium itself isn't available in this sandbox, don't retry other routes.
        if (r.stdout.includes("no browser in this sandbox") || r.stdout.includes("browser did not start")) break;
      }
      allProblems.push(...problems);
    } catch (e) {
      console.warn(`Browser check could not run for ${route}:`, e);
    }
  }
  return [...new Set(allProblems)].slice(0, 6);
}

/** URL paths of the static API routes among the changed files (dynamic [id] routes are skipped). */
export function apiRoutesFor(changed: string[]): string[] {
  return changed
    .map((f) => f.replace(/^\.?\//, "").match(/^(?:src\/)?app\/(api\/.*?)\/?route\.(?:ts|js)$/)?.[1])
    .filter((p): p is string => !!p && !p.includes("["))
    .map((p) => `/${p.replace(/\([^)]*\)\//g, "").replace(/\/$/, "")}`);
}

/** Source files named in tsc, runtime, API, browser, or duplicate-db problem lines. */
export function problemFiles(problems: string[], changed: string[] = []): string[] {
  const normalizedChanged = changed.map((f) => f.replace(/^\.?\//, ""));
  const files = problems.flatMap((p) => {
    const out: string[] = [];

    // 1. TypeScript error line: "app/layout.tsx(3,1): error ..."
    const tsFile = p.match(/^([\w./@-]+\.(?:tsx?|jsx?))\(\d+,\d+\)/)?.[1];
    if (tsFile) out.push(tsFile.replace(/^\.?\//, ""));

    // 2. Duplicate database modules: "Duplicate database modules found (lib/db.ts, src/lib/db.ts)."
    const dupMatch = p.match(/^Duplicate database modules found \(([^)]+)\)/);
    if (dupMatch) {
      out.push(...dupMatch[1].split(",").map((s) => s.trim()).filter(Boolean));
    }

    // 3. Missing module / package: include package.json so the agent sees installed deps.
    if (/Module not found|Can't resolve|Cannot find module/i.test(p)) {
      out.push("package.json");
    }

    // 4. Failing API route: match GET/POST/PUT/PATCH/DELETE /api/... anywhere in a check or QA line.
    const route = p.match(/\b(?:GET|POST|PUT|PATCH|DELETE)\s+(\/api\/[\w/-]+)/)?.[1];
    if (route) {
      const exactRe = new RegExp(
        `^(?:src/)?app/${route.slice(1).replace(/\//g, "/(?:\\([^)]+\\)/)?")}/route\\.(?:ts|js)$`,
      );
      let matched = normalizedChanged.filter((f) => exactRe.test(f));
      if (!matched.length) {
        const parts = route.slice(1).split("/");
        const dynRe = new RegExp(
          `^(?:src/)?app/${parts
            .map((seg) => `(?:\\([^)]+\\)/)?(?:${seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}|\\[[^/]+\\])`)
            .join("/")}/route\\.(?:ts|js)$`,
        );
        matched = normalizedChanged.filter((f) => dynRe.test(f));
      }
      out.push(...(matched.length ? matched : [`app${route}/route.ts`]), "lib/db.ts");
    }

    // 5. Any file path mentioned anywhere in the error text (.ts, .tsx, .js, .jsx, .css).
    const named = [
      ...p.matchAll(/((?:src\/)?(?:app|components|lib)\/[\w\-./[\]()]+\.(?:tsx?|jsx?|css))/g),
    ].map((m) => m[1].replace(/^\.?\//, ""));
    out.push(...named);

    // 6. Page, browser console, or interactive QA error: also send user UI page/component files
    // so the repair agent sees both any named file and the parent page that renders it.
    if (
      p.startsWith("The browser console") ||
      p.startsWith("The app's home page") ||
      p.startsWith("Page /") ||
      p.startsWith("Server log trace:") ||
      /^\[QA (?:console|form_submit|interaction|broken_image|layout_overflow)\b/i.test(p) ||
      /\b(?:form_submit|interaction|broken_image|layout_overflow)\b/i.test(p)
    ) {
      const pages = normalizedChanged.filter(
        (f) => /^(?:src\/)?(?:app|components)\/.*\.[jt]sx$/.test(f) && !/components\/ui\//.test(f),
      );
      out.push(...pages);
    }

    return out;
  });
  return [...new Set(files)].slice(0, 8);
}

/** Current contents of the given files in the sandbox; unreadable files are skipped. */
export async function readSandboxFiles(sandboxId: string, paths: string[]): Promise<Record<string, string>> {
  const sandbox = await getSandbox(sandboxId);
  const out: Record<string, string> = {};
  const entries = await Promise.all(
    paths.map(async (path) => {
      try {
        return [path, (await sandbox.files.read(path)).slice(0, 12_000)] as const;
      } catch {
        return null;
      }
    }),
  );
  for (const entry of entries) {
    if (entry) out[entry[0]] = entry[1];
  }
  return out;
}

export interface RepairPromptOptions {
  projectFiles?: string[];
  repeatedError?: boolean;
  noEditsLastTry?: boolean;
}

/**
 * The repair instruction. It carries the current text of each broken file plus
 * the list of project files so the agent can inspect imports, install missing
 * packages, or remove duplicates instead of guessing blindly.
 */
export function repairPrompt(
  problems: string[],
  files: Record<string, string> = {},
  options: RepairPromptOptions = {},
): string {
  const report = problems.join("\n").slice(0, MAX_REPORT);
  const shown = Object.entries(files)
    .map(([path, text]) => `--- ${path} (current contents) ---\n${text}`)
    .join("\n\n");
  const fileList = options.projectFiles?.length
    ? `\nProject files in the sandbox:\n${options.projectFiles.slice(0, 40).map((f) => `- ${f}`).join("\n")}\n`
    : "";
  const escalation =
    options.repeatedError || options.noEditsLastTry
      ? `\nIMPORTANT: The previous repair attempt ${options.noEditsLastTry ? "did not modify any files" : "produced the exact same error"}. Do NOT repeat the same edit or claim it is fixed without making a real root-cause change. Use readFiles to inspect imported modules and fix the underlying cause.\n`
      : "";

  return `Your code was checked before being shown to the user and it is broken. You must fix the root cause now by calling createOrUpdateFiles (and/or terminal if you need to install a missing npm package or delete a duplicate file). Replying without actually fixing the files does not fix anything. Do not start or restart the dev server manually; it reloads by itself.
${escalation}
Problems found:
${report}
${fileList}${shown ? `\nCurrent contents of relevant files:\n\n${shown}\n` : ""}
Repair checklist:
- Missing package ("Module not found" / "Can't resolve"): install it with terminal (\`npm install <pkg> --yes\`) or switch to a package already in package.json.
- Server/Client boundary ("Event handlers cannot be passed to Client Component props" / hooks in Server Component): add \`"use client";\` at the top of the interactive component.
- Hydration / invalid HTML nesting (e.g. button inside button, div inside p): fix the JSX element hierarchy.
- Duplicate database module: keep a single \`lib/db.ts\`, update imports to \`@/lib/db\`, and delete the duplicate file with \`rm <path>\` via terminal.
- Broken local image (\`broken_image\`): make sure the referenced image exists under \`public/\` (or \`/uploads/...\`) with an exact matching filename, or replace broken local \`<img>\` paths with valid assets / inline SVG.
- Mobile horizontal overflow (\`layout_overflow\` on 390px viewport): add \`overflow-x-hidden\` on outer containers, \`min-w-0\` on flex/grid children, and \`flex-wrap\` or responsive widths on wide rows/tables.
- Use plain quotes ("next" or 'next') for imports, close every JSX tag, and only import components that exist.

When everything is fixed, end with the same <task_summary> format as before.`;
}
