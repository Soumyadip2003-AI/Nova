import { getSandbox } from "./utils";
import { DEV_SERVER_LOG, ensureDevServer } from "@/lib/project-files";

/* Self-healing check: after the agent writes code, Nova verifies it the way a
   developer would before handing it over, and feeds any problems back to the
   agent to fix. Two checks:
   1. TypeScript: `tsc --noEmit`, keeping only errors in files the agent wrote,
      so a template's own warnings never send it chasing code it did not touch.
   2. The running app: the preview's home page must load without a server error
      or a Next.js compile/runtime error page.
   A third check, browserCheck, loads the page in a real browser (see below). */

export type VerifyResult = { ok: boolean; problems: string[] };

const MAX_REPORT = 3500;
const ERROR_PAGE = /Failed to compile|Build Error|Unhandled Runtime Error|Module not found|SyntaxError|ReferenceError|TypeError:/;

/** tsc output lines (with their indented continuations) that mention a changed file. */
export function typeErrorsFor(tscOutput: string, changed: string[]): string[] {
  const wanted = changed.map((p) => p.replace(/^\.?\//, ""));
  const out: string[] = [];
  let keep = false;
  for (const line of tscOutput.split("\n")) {
    if (/\(\d+,\d+\): error TS\d+/.test(line)) {
      keep = wanted.some((f) => line.startsWith(f) || line.includes(`/${f}`));
      if (keep) out.push(line.trim());
    } else if (keep && /^\s+/.test(line) && line.trim()) {
      out[out.length - 1] += ` ${line.trim()}`;
    }
  }
  return out;
}

/** The page check: a server error, or a Next.js error page in the HTML. */
export function pageProblem(status: number, html: string): string | null {
  if (status === 0) return "The app's home page did not respond.";
  // A server render error's message is only in the page's data payload on a
  // 500, where the error-page pattern below finds nothing.
  const rsc = status >= 500 ? renderError(html) : "";
  const m = html.match(ERROR_PAGE);
  // The error page names the file, line and cause; pass that on so a repair
  // knows where to look instead of only "HTTP 500".
  const detail = rsc || (m && m.index !== undefined ? errorDetail(html, m.index) : "");
  if (status >= 500) return `The app's home page returns HTTP ${status}${detail ? `: ${detail}` : m ? ` (${m[0]})` : ""}.`;
  return m ? `The app's home page shows an error: ${detail || m[0]}.` : null;
}

/**
 * The message of a server render error from the payload Next.js embeds in the
 * page, e.g. f:E{"digest":"…","name":"Error","message":"Event handlers cannot
 * be passed to Client Component props…"}. Without it a repair was told only
 * "HTTP 500", guessed twice and failed.
 */
export function renderError(html: string): string {
  const m = html.match(/\\"name\\":\\"(\w*Error)\\",\\"message\\":\\"([\s\S]{1,1500}?)\\",\\"/);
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
    .slice(0, 500);
}

/** Readable text around an error found in the page's HTML. */
function errorDetail(html: string, index: number): string {
  return html
    .slice(index, index + 1200)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\\n/g, " ")
    .replace(/&[a-z]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);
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

  const problems: string[] = [];
  const dupDb = duplicateDbProblem(changed);
  if (dupDb) problems.push(dupDb);

  const codeFiles = changed.filter((f) => /\.(tsx?|jsx?)$/.test(f));
  if (codeFiles.length) {
    // The sandbox has 2 GB with ~1.2 GB free beside next dev. The cap keeps a
    // runaway tsc from pushing the dev server out of memory; 320 MB was too
    // little for the template's 53 components (tsc aborted, checking nothing).
    const tsc = await run("NODE_OPTIONS=--max-old-space-size=768 npx tsc --noEmit --pretty false -p . 2>&1 | head -200", 90_000);
    problems.push(...typeErrorsFor(tsc, codeFiles).slice(0, 20));
  }

  // The dev server must be up before the app can be judged; if it died, start
  // it again (its own crash is not a problem in the agent's code to repair).
  // Budget: this whole check runs in one step, under Vercel's 300s limit.
  const server = await ensureDevServer(sandbox, 40_000);
  if (server === "down") {
    const log = await run(`tail -c 1500 ${DEV_SERVER_LOG} 2>/dev/null || true`, 10_000);
    problems.push(`The app's server does not start. Its last output: ${log.replace(/\s+/g, " ").trim().slice(-800) || "(none)"}`);
    return { ok: false, problems };
  }

  // Give the dev server a moment to recompile what was just written.
  const page = await run(
    "sleep 2; curl -s -m 40 -o /tmp/nova-page.html -w '%{http_code}' http://localhost:3000 || true; echo; head -c 150000 /tmp/nova-page.html 2>/dev/null",
    50_000,
  );
  const [statusLine = "", ...rest] = page.trimStart().split("\n");
  const pageIssue = pageProblem(Number(statusLine.trim()) || 0, rest.join("\n"));
  if (pageIssue) problems.push(pageIssue);

  // Full-stack apps: each API route the agent wrote must answer GET without a
  // server error (405 for POST-only routes is fine).
  for (const route of apiRoutesFor(changed).slice(0, 4)) {
    // Each route can take 20 seconds; stay inside the step's 300-second limit.
    if (Date.now() - started > 200_000) break;
    const out = await run(`curl -s -m 15 -o /tmp/nova-api.txt -w '%{http_code}' http://localhost:3000${route} || true; echo; head -c 400 /tmp/nova-api.txt 2>/dev/null`, 20_000);
    const [code = "", ...body] = out.trimStart().split("\n");
    const status = Number(code.trim()) || 0;
    if (status === 0 || status >= 500) {
      problems.push(`GET ${route} ${status ? `returns HTTP ${status}` : "did not respond"}${body.join(" ").trim() ? `: ${body.join(" ").replace(/\s+/g, " ").trim().slice(0, 300)}` : ""}`);
    }
  }

  return { ok: problems.length === 0, problems };
}

/* 3. The browser: React reports invalid HTML (a button inside a button) and
   hydration mismatches only as console errors in the browser, after its
   JavaScript runs, so the curl check above cannot see them. The sandbox
   template ships headless Chromium for this (sandbox-templates/nextjs/
   check-console.mjs). Runs as its own step: verifySandbox can take most of a
   step's 300 seconds already. Only the home page is loaded. */

const BROWSER_CHECK = "/opt/nova-check/check-console.mjs";
type ConsoleEntry = { text: string; location?: string };

/** Console entries that are not the app's fault: dev-server chatter, missing icons, other sites' assets. */
function isConsoleNoise({ text, location = "" }: ConsoleEntry): boolean {
  if (/\[HMR\]|\[Fast Refresh\]|webpack-hmr|WebSocket connection|Download the React DevTools|favicon/i.test(`${text} ${location}`)) return true;
  if (/Failed to load resource|net::ERR_/i.test(text)) {
    // A missing image or a flaky font host is not worth failing a build; the
    // app's own server answering 5xx (a broken API route) is.
    const local = !location || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(location);
    return !local || !/status of 5\d\d/.test(text);
  }
  return false;
}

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
  for (const route of routes) {
    // Stay well inside the step's 300s limit across multiple routes.
    if (allProblems.length >= 4 || Date.now() - started > 150_000) break;
    try {
      const url = `http://localhost:3000${route === "/" ? "" : route}`;
      const r = await sandbox.commands.run(
        `test -f ${BROWSER_CHECK} || { echo '{"skipped":"no browser in this sandbox"}'; exit 0; }; timeout 45 node ${BROWSER_CHECK} ${url} 2>&1 | tail -c 20000`,
        { timeoutMs: 60_000 },
      );
      const problems = consoleProblems(r.stdout, route);
      if (!problems.length && !r.stdout.trim().startsWith("[")) {
        console.warn(`Browser check skipped for ${route}:`, r.stdout.slice(-300));
        // If Chromium itself isn't available in this sandbox, don't retry other routes.
        if (r.stdout.includes("no browser in this sandbox") || r.stdout.includes("browser did not start")) break;
      }
      allProblems.push(...problems);
    } catch (e) {
      console.warn(`Browser check could not run for ${route}:`, e);
    }
  }
  return allProblems.slice(0, 4);
}

/** URL paths of the static API routes among the changed files (dynamic [id] routes are skipped). */
export function apiRoutesFor(changed: string[]): string[] {
  return changed
    .map((f) => f.replace(/^\.?\//, "").match(/^(?:src\/)?app\/(api\/.*?)\/?route\.(?:ts|js)$/)?.[1])
    .filter((p): p is string => !!p && !p.includes("["))
    .map((p) => `/${p.replace(/\([^)]*\)\//g, "").replace(/\/$/, "")}`);
}

/** Source files named in tsc problem lines, e.g. "app/layout.tsx(3,1): error ...". */
export function problemFiles(problems: string[], changed: string[] = []): string[] {
  const files = problems
    .flatMap((p) => {
      const tsFile = p.match(/^([\w./@-]+\.(?:tsx?|jsx?))\(\d+,\d+\)/)?.[1];
      if (tsFile) return [tsFile];
      // A failing API route: its handler, and the database module it most likely uses.
      const route = p.match(/^GET (\/api\/[\w/-]+)/)?.[1];
      if (route) return [`app${route}/route.ts`, "lib/db.ts"];
      if (!p.startsWith("The browser console") && !p.startsWith("The app's home page")) return [];
      // A console error rarely names a file outright; its stack may
      // ("./app/recipe-app.tsx:12:5"). Otherwise send the page files the agent
      // wrote: without the code in front of it, a repair replies "fixed"
      // without editing anything.
      const named = [...p.matchAll(/((?:src\/)?(?:app|components)\/[\w\-./[\]()]+\.[jt]sx)/g)].map((m) => m[1]);
      const pages = changed
        .map((f) => f.replace(/^\.?\//, ""))
        .filter((f) => /^(?:src\/)?(?:app|components)\/.*\.[jt]sx$/.test(f) && !/components\/ui\//.test(f));
      return [...named, ...pages];
    });
  return [...new Set(files)].slice(0, 5);
}

/** Current contents of the given files in the sandbox; unreadable files are skipped. */
export async function readSandboxFiles(sandboxId: string, paths: string[]): Promise<Record<string, string>> {
  const sandbox = await getSandbox(sandboxId);
  const out: Record<string, string> = {};
  for (const path of paths) {
    try {
      out[path] = (await sandbox.files.read(path)).slice(0, 12_000);
    } catch {
      // A file named in an error may not exist; the problem text still guides the fix.
    }
  }
  return out;
}

/**
 * The repair instruction. It carries the current text of each broken file:
 * without it, models replied "fixed" from memory of their earlier answer
 * without editing anything, and the check failed again.
 */
export function repairPrompt(problems: string[], files: Record<string, string> = {}): string {
  const report = problems.join("\n").slice(0, MAX_REPORT);
  const shown = Object.entries(files)
    .map(([path, text]) => `--- ${path} (current contents) ---\n${text}`)
    .join("\n\n");
  return `Your code was checked before being shown to the user and it is broken. You must fix it now by calling createOrUpdateFiles with the corrected, complete contents of every file listed. Replying without calling createOrUpdateFiles does not fix anything. Do not start or restart the app; it reloads by itself.

Problems found:
${report}
${shown ? `\nThe files as they are right now:\n\n${shown}\n` : ""}
Common causes: import paths must use plain quotes ("next" or 'next'), never backticks; every JSX tag must be closed; only import components that exist.

When everything is fixed, end with the same <task_summary> format as before.`;
}
