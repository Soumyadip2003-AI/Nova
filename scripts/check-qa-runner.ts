import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  DESTRUCTIVE_LABEL_PATTERN,
  QA_RUNNER_SCRIPT,
  isDestructiveLabel,
  parseQaReport,
  type QAIssue,
} from "../src/inngest/qa-runner-script";
import { problemFiles, repairPrompt } from "../src/inngest/verify";

// 1. Destructive label guard blocks dangerous/auth-exit controls and allows safe actions
const destructiveLabels = [
  "Delete account",
  "Sign out",
  "signout",
  "Remove all",
  "Reset database",
  "Log out",
  "logout",
  "Destroy workspace",
  "Clear all",
  "Purge cache",
  "Wipe data",
  "Unsubscribe",
  "Deactivate",
  "Drop table",
  "Cancel subscription",
  "delete_item",
];
for (const label of destructiveLabels) {
  assert.equal(isDestructiveLabel(label), true, `Expected destructive label blocked: "${label}"`);
}
assert.ok(DESTRUCTIVE_LABEL_PATTERN.test("Delete account"));

const safeLabels = [
  "Add task",
  "Submit",
  "Save note",
  "Create project",
  "Create",
  "Filter",
  "Search",
  "New item",
  "Apply",
  "Next",
  "Open dropdown",
  "Preset theme",
  "",
];
for (const label of safeLabels) {
  assert.equal(isDestructiveLabel(label), false, `Expected safe label allowed: "${label}"`);
}

// 2. QA_RUNNER_SCRIPT passes ESM syntax check & contains required module resolution / passes
execFileSync("node", ["--input-type=module", "--check"], { input: QA_RUNNER_SCRIPT });
assert.ok(QA_RUNNER_SCRIPT.includes("/opt/ms-playwright"));
assert.ok(QA_RUNNER_SCRIPT.includes("/opt/nova-check/node_modules/playwright-core/index.mjs"));
assert.ok(QA_RUNNER_SCRIPT.includes("--no-sandbox"));
assert.ok(QA_RUNNER_SCRIPT.includes("qa@example.com"));
assert.ok(QA_RUNNER_SCRIPT.includes("Nova QA Test"));
assert.ok(QA_RUNNER_SCRIPT.includes("page.reload"));
assert.ok(QA_RUNNER_SCRIPT.includes("390"));
assert.ok(QA_RUNNER_SCRIPT.includes("844"));

// 3. parseQaReport handles all 6 QAIssueKind types cleanly
const allSixIssues: QAIssue[] = [
  { kind: "console", text: "Hydration failed because the server rendered HTML didn't match", location: "http://localhost:3000/" },
  { kind: "network_5xx", method: "POST", status: 500, location: "http://localhost:3000/api/notes", text: "POST /api/notes returns HTTP 500: no such table" },
  { kind: "interaction", text: 'Clicking "Toggle" threw Uncaught TypeError: x is not a function' },
  { kind: "form_submit", text: "Page rendered empty body after form submission and reload", location: "http://localhost:3000/" },
  { kind: "broken_image", text: "Broken local image: /images/hero.png", location: "/images/hero.png" },
  { kind: "layout_overflow", text: "Horizontal overflow on 390px mobile viewport (scrollWidth 480px > 390px)", location: "http://localhost:3000/" },
];
const parsedAllSix = parseQaReport(`debug noise\n${JSON.stringify({ ok: false, issues: allSixIssues })}`, "/notes");
assert.equal(parsedAllSix.length, 6);
assert.ok(parsedAllSix[0].includes("console") && parsedAllSix[0].includes("/notes"));
assert.ok(parsedAllSix[1].includes("network_5xx") && parsedAllSix[1].includes("POST /api/notes returns HTTP 500"));
assert.ok(parsedAllSix[2].includes("interaction") && parsedAllSix[2].includes("Toggle"));
assert.ok(parsedAllSix[3].includes("form_submit") && parsedAllSix[3].includes("empty body"));
assert.ok(parsedAllSix[4].includes("broken_image") && parsedAllSix[4].includes("/images/hero.png"));
assert.ok(parsedAllSix[5].includes("layout_overflow") && parsedAllSix[5].includes("480px > 390px"));

// 4. parseQaReport filters HMR / DevTools / favicon / external non-5xx noise, deduplicates, and caps at 6
const noisyAndDuplicate: QAIssue[] = [
  { kind: "console", text: "[HMR] connected", location: "http://localhost:3000/_next/static/chunks/main.js" },
  { kind: "console", text: "[Fast Refresh] rebuilding" },
  { kind: "console", text: "Download the React DevTools for a better development experience" },
  { kind: "console", text: "Failed to load resource: the server responded with a status of 404", location: "http://localhost:3000/favicon.ico" },
  { kind: "console", text: "Failed to load resource: net::ERR_NAME_NOT_RESOLVED", location: "https://cdn.example.com/font.woff2" },
  { kind: "console", text: "Uncaught ReferenceError: foo is not defined" },
  { kind: "console", text: "Uncaught ReferenceError: foo is not defined" },
  { kind: "network_5xx", method: "GET", status: 500, location: "http://localhost:3000/api/a", text: "GET /api/a returns HTTP 500" },
  { kind: "network_5xx", method: "POST", status: 502, location: "http://localhost:3000/api/b", text: "POST /api/b returns HTTP 502" },
  { kind: "interaction", text: 'Clicking "Tab 2" threw Error 1' },
  { kind: "form_submit", text: "Form submission threw Error 2" },
  { kind: "broken_image", text: "Broken local image: /a.png" },
  { kind: "layout_overflow", text: "Horizontal overflow on 390px mobile viewport (scrollWidth 420px > 390px)" },
];
const filtered = parseQaReport(JSON.stringify({ ok: false, issues: noisyAndDuplicate }), "/");
assert.equal(filtered.length, 6, "caps output at 6 actionable lines after filtering noise and duplicates");
assert.ok(filtered.every((line) => !/HMR|Fast Refresh|React DevTools|favicon|cdn\.example\.com/.test(line)));
assert.equal(filtered.filter((line) => line.includes("foo is not defined")).length, 1, "deduplicates identical issues");

// 5. parseQaReport supports legacy array format and safely returns [] for skipped/ok/garbage
const legacy = parseQaReport(JSON.stringify([{ text: "Uncaught Error: legacy boom", location: "http://localhost:3000/" }]), "/");
assert.equal(legacy.length, 1);
assert.ok(legacy[0].includes("console") && legacy[0].includes("legacy boom"));

assert.deepEqual(parseQaReport(JSON.stringify({ ok: true, issues: [] }), "/"), []);
assert.deepEqual(parseQaReport('{"skipped":"browser did not start: no chromium"}', "/"), []);
assert.deepEqual(parseQaReport('{"skipped":"page did not load: timeout"}', "/"), []);
assert.deepEqual(parseQaReport("", "/"), []);
assert.deepEqual(parseQaReport("not json at all\nrandom output", "/"), []);
assert.deepEqual(parseQaReport('{"ok":false,"issues":[{"kind":"console"', "/"), []);

// 6. problemFiles maps POST/PUT/PATCH/DELETE/GET /api/* QA failures and UI QA failures
assert.deepEqual(
  problemFiles(["POST /api/notes returns HTTP 500"]),
  ["app/api/notes/route.ts", "lib/db.ts"],
);
assert.deepEqual(
  problemFiles(
    ["[QA network_5xx on home page (/)] POST /api/notes returns HTTP 500: no such table: notes"],
    ["src/app/api/notes/route.ts", "lib/db.ts", "app/page.tsx"],
  ),
  ["src/app/api/notes/route.ts", "lib/db.ts"],
);
assert.deepEqual(
  problemFiles(
    ["[QA network_5xx on /notes] PATCH /api/notes/42 returns HTTP 500"],
    ["app/api/notes/[id]/route.ts", "lib/db.ts"],
  ),
  ["app/api/notes/[id]/route.ts", "lib/db.ts"],
);

const overflowFiles = problemFiles(
  ["[QA layout_overflow on home page (/)] Horizontal overflow on 390px mobile viewport (scrollWidth 480px > 390px)"],
  ["app/page.tsx", "components/notes-board.tsx", "components/ui/button.tsx", "app/api/notes/route.ts", "lib/db.ts"],
);
assert.deepEqual(overflowFiles, ["app/page.tsx", "components/notes-board.tsx"]);

const brokenImgFiles = problemFiles(
  ["[QA broken_image on /about] Broken local image: /images/team.png"],
  ["app/about/page.tsx", "components/navbar.tsx", "components/ui/card.tsx"],
);
assert.deepEqual(brokenImgFiles, ["app/about/page.tsx", "components/navbar.tsx"]);

const interactionFiles = problemFiles(
  ["[QA interaction on home page (/)] Clicking \"Save\" threw Uncaught TypeError"],
  ["app/page.tsx", "components/editor.tsx", "components/ui/dialog.tsx"],
);
assert.deepEqual(interactionFiles, ["app/page.tsx", "components/editor.tsx"]);

const formSubmitFiles = problemFiles(
  ["[QA form_submit on home page (/)] Page rendered empty body after form submission and reload"],
  ["app/page.tsx", "components/note-form.tsx"],
);
assert.deepEqual(formSubmitFiles, ["app/page.tsx", "components/note-form.tsx"]);

// 7. repairPrompt includes broken_image & mobile overflow checklist guidance
const qaPrompt = repairPrompt(["[QA layout_overflow on home page (/)] Horizontal overflow"], { "app/page.tsx": "<main />" });
assert.ok(qaPrompt.includes("broken_image"));
assert.ok(qaPrompt.includes("overflow-x-hidden"));
assert.ok(qaPrompt.includes("min-w-0"));
assert.ok(qaPrompt.includes("flex-wrap"));

console.log("qa-runner self-check: ok");
