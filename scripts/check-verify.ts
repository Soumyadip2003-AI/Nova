import assert from "node:assert/strict";
import {
  apiRoutesFor,
  consoleProblems,
  duplicateDbProblem,
  extractServerLogErrors,
  pageProblem,
  pageRoutesFor,
  problemFiles,
  renderError,
  repairPrompt,
  stripAnsi,
  typeErrorsFor,
} from "../src/inngest/verify";

// 1. typeErrorsFor includes changed files AND user-owned files written via terminal, while ignoring components/ui and node_modules
const tscOut = [
  "components/ui/button.tsx(12,5): error TS2322: template warning",
  "node_modules/foo/index.d.ts(1,1): error TS1005: ignore",
  "lib/db.ts(8,3): error TS2304: Cannot find name 'Database'.",
  "  Did you mean 'DataView'?",
  "app/page.tsx(20,9): error TS2322: Type 'number' is not assignable to type 'string'.",
].join("\n");
const tsErrors = typeErrorsFor(tscOut, ["app/page.tsx"]);
assert.equal(tsErrors.length, 2);
assert.ok(tsErrors[0].includes("lib/db.ts(8,3)") && tsErrors[0].includes("DataView"));
assert.ok(tsErrors[1].includes("app/page.tsx(20,9)"));

// 2. renderError handles both escaped RSC payloads and unescaped JSON payloads, stripping ANSI
assert.equal(
  renderError('f:E{\\"name\\":\\"Error\\",\\"message\\":\\"Event handlers cannot be passed to Client Component props\\",\\"digest\\":\\"1\\"}'),
  "Error: Event handlers cannot be passed to Client Component props",
);
assert.equal(
  renderError('{"name":"TypeError","message":"Cannot read properties of undefined"}'),
  "TypeError: Cannot read properties of undefined",
);

// 3. pageProblem names the specific route and extracts Turbopack / Next 15 errors
const subpageErr = pageProblem(500, "<div>Turbopack Error: Module not found: Can't resolve 'recharts'</div>", "/dashboard");
assert.ok(subpageErr?.startsWith("Page /dashboard returns HTTP 500"));
assert.ok(subpageErr?.includes("recharts"));
assert.equal(pageProblem(200, "<html><body>OK</body></html>", "/"), null);

// 4. extractServerLogErrors strips ANSI and captures recent error trace
const serverLog = "\u001b[32m✓ Ready\u001b[0m\n\u001b[31m⨯ Error: ENOENT no such file app/actions.ts\u001b[0m\n    at load (app/actions.ts:14:3)\n";
assert.equal(stripAnsi("\u001b[31mred\u001b[0m"), "red");
const trace = extractServerLogErrors(serverLog);
assert.ok(trace.includes("ENOENT no such file app/actions.ts"));

// 5. problemFiles extracts .ts/.tsx files, package.json on missing module, duplicate DBs, and src/app API routes
const pf1 = problemFiles(
  [
    "Duplicate database modules found (lib/db.ts, src/lib/db.ts). Keep a single database helper.",
    "Page /dashboard returns HTTP 500: Module not found: Can't resolve 'recharts' in app/dashboard/chart.tsx",
    "GET /api/tasks returns HTTP 500",
  ],
  ["src/app/api/tasks/route.ts", "app/dashboard/chart.tsx", "lib/db.ts", "src/lib/db.ts"],
);
assert.ok(pf1.includes("lib/db.ts"));
assert.ok(pf1.includes("src/lib/db.ts"));
assert.ok(pf1.includes("package.json"));
assert.ok(pf1.includes("app/dashboard/chart.tsx"));
assert.ok(pf1.includes("src/app/api/tasks/route.ts"));

// 6. pageRoutesFor, apiRoutesFor, duplicateDbProblem, consoleProblems
assert.deepEqual(
  pageRoutesFor(["app/page.tsx", "app/(marketing)/pricing/page.tsx", "app/posts/[id]/page.tsx", "src/app/settings/page.tsx"]),
  ["/", "/pricing", "/settings"],
);
assert.deepEqual(apiRoutesFor(["app/api/tasks/route.ts", "app/api/tasks/[id]/route.ts"]), ["/api/tasks"]);
assert.ok(duplicateDbProblem(["lib/db.ts", "app/lib/db.ts"]));
assert.equal(duplicateDbProblem(["lib/db.ts"]), null);
assert.ok(consoleProblems('[{"text":"Hydration failed","location":"http://localhost:3000/"}]', "/")[0].includes("home page"));

// 7. repairPrompt includes project file list, checklist, and escalation notice on repeated failure
const prompt = repairPrompt(["Module not found: Can't resolve 'recharts'"], { "package.json": "{}" }, {
  projectFiles: ["app/page.tsx", "lib/db.ts"],
  repeatedError: true,
});
assert.ok(prompt.includes("produced the exact same error"));
assert.ok(prompt.includes("- lib/db.ts"));
assert.ok(prompt.includes("npm install"));

console.log("verify self-check: ok");
