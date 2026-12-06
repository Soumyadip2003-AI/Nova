// Nova's browser check: loads the app's home page in headless Chromium and
// prints the console errors and uncaught exceptions as a JSON array. React
// reports invalid HTML nesting and hydration mismatches only here, in the
// browser, so a curl of the page cannot see them.
// Usage: node /opt/nova-check/check-console.mjs [url]
// Prints {"skipped": reason} when the browser itself cannot run, so the caller
// never blames the user's app for a problem in the check.
process.env.PLAYWRIGHT_BROWSERS_PATH ??= "/opt/ms-playwright";
const { chromium } = await import("playwright-core");

const url = process.argv[2] ?? "http://localhost:3000";
const errors = [];
const pending = [];

/** console.error("In HTML, %s cannot be...", "<button>") as one readable line. */
async function format(msg) {
  const args = await Promise.all(msg.args().map((a) => a.jsonValue().catch(() => String(a))));
  if (!args.length) return msg.text();
  const [first, ...rest] = args;
  const head = typeof first === "string"
    ? first.replace(/%[sdifoOc]/g, (t) => (t === "%c" ? (rest.shift(), "") : rest.length ? String(rest.shift()) : t))
    : JSON.stringify(first);
  return [head, ...rest.map((r) => (typeof r === "string" ? r : JSON.stringify(r)))].join(" ");
}

let browser;
try {
  browser = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
} catch (e) {
  console.log(JSON.stringify({ skipped: `browser did not start: ${String(e?.message ?? e).slice(0, 200)}` }));
  process.exit(0);
}
try {
  const page = await browser.newPage();
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const location = msg.location()?.url ?? "";
    pending.push(format(msg).catch(() => msg.text()).then((text) => errors.push({ text, location })));
  });
  page.on("pageerror", (e) => errors.push({ text: `Uncaught ${e.name}: ${e.message}`, location: "" }));
  try {
    await page.goto(url, { waitUntil: "load", timeout: 30_000 });
  } catch (e) {
    // The page check (curl) already reports a page that does not load.
    console.log(JSON.stringify({ skipped: `page did not load: ${String(e?.message ?? e).slice(0, 200)}` }));
    process.exit(0);
  }
  // Client data fetches (a list loaded from an API route) render after load.
  // Not "networkidle": the dev server's hot-reload socket can keep it waiting.
  await page.waitForTimeout(3000);
  await Promise.all(pending);
  // Short enough that the whole JSON line survives the caller's output cap.
  console.log(JSON.stringify(errors.slice(0, 8).map((e) => ({ ...e, text: e.text.slice(0, 1500) }))));
} finally {
  await browser.close().catch(() => {});
}
