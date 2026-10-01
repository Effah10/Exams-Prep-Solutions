// Local-only layout check for the Exam Papers fixture. Needs `next dev` on BASE and a local Chrome or Edge.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = process.env.OUT_DIR ?? "docs/screenshots/exam-papers-layout";
const PORT = 9333;
const BROWSERS = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];

const browserPath = BROWSERS.find((path) => existsSync(path));
if (!browserPath) throw new Error("No Chrome or Edge found");
mkdirSync(OUT, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), "eps-layout-"));
const browser = spawn(browserPath, [`--remote-debugging-port=${PORT}`, "--headless=new", `--user-data-dir=${profile}`, "--no-first-run", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
const cleanup = () => {
  try { browser.kill(); } catch {}
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
};
process.on("exit", cleanup);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let target;
for (let i = 0; i < 50 && !target; i += 1) {
  await sleep(200);
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    target = list.find((item) => item.type === "page");
  } catch {}
}
if (!target) throw new Error("Browser did not start");

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve) => ws.addEventListener("open", resolve, { once: true }));
let nextId = 0;
const pending = new Map();
const problems = [];
ws.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    pending.get(message.id)(message);
    pending.delete(message.id);
  } else if (message.method === "Runtime.exceptionThrown") {
    problems.push(`exception: ${message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text}`);
  } else if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
    problems.push(`console.error: ${message.params.args.map((arg) => arg.value ?? arg.description ?? "").join(" ").slice(0, 300)}`);
  }
});
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = (nextId += 1);
    pending.set(id, (message) => (message.error ? reject(new Error(`${method}: ${message.error.message}`)) : resolve(message.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (expression) => {
  const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? expression);
  return result.result.value;
};
const key = async (name) => {
  const codes = { Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38, Tab: 9, " ": 32 };
  const base = { key: name, code: name === " " ? "Space" : name, windowsVirtualKeyCode: codes[name], nativeVirtualKeyCode: codes[name] };
  await send("Input.dispatchKeyEvent", { type: "keyDown", ...base, ...(name === "Enter" ? { text: "\r" } : name === " " ? { text: " " } : {}) });
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  await sleep(150);
};
await send("Runtime.enable");
await send("Page.enable");

async function open(path, { width = 1440, height = 900, mobile = false } = {}) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
  await send("Page.navigate", { url: `${BASE}${path}` });
  for (let i = 0; i < 150; i += 1) {
    await sleep(200);
    const ready = await evaluate(`document.readyState === "complete" && Boolean(document.querySelector("[data-admin-shell] main h1"))`).catch(() => false);
    if (ready) break;
  }
  await sleep(900);
}

async function shot(name, fullPage = false) {
  const params = { format: "png" };
  if (fullPage) {
    const size = await evaluate(`({ w: innerWidth, h: document.documentElement.scrollHeight })`);
    params.captureBeyondViewport = true;
    params.clip = { x: 0, y: 0, width: size.w, height: Math.min(size.h, 4000), scale: 1 };
  }
  const { data } = await send("Page.captureScreenshot", params);
  writeFileSync(join(OUT, `${name}.png`), Buffer.from(data, "base64"));
}

const results = [];
const check = (label, ok, detail = "") => {
  results.push({ label, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
};

const layoutProbe = `(() => {
  const main = document.querySelector("[data-admin-shell] main");
  const actions = [...main.querySelectorAll("header button, header a")].filter((el) => el.offsetParent && !el.closest('[class*="notice"]') && !el.closest("[role=dialog]"));
  const overflowing = [...main.querySelectorAll("*")].filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.right > innerWidth + 1 && !el.closest('[role="dialog"]');
  }).map((el) => el.tagName + "." + el.className).slice(0, 3);
  return {
    scroll: document.documentElement.scrollWidth - innerWidth,
    offscreen: overflowing,
    headHeights: actions.map((el) => Math.round(el.getBoundingClientRect().height)),
  };
})()`;

async function layout(label, { minTouch = 36, maxDesktop = 40 } = {}) {
  const probe = await evaluate(layoutProbe);
  check(`${label}: no horizontal scroll`, probe.scroll <= 0, `extra ${probe.scroll}px`);
  check(`${label}: nothing past the right edge`, probe.offscreen.length === 0, probe.offscreen.join(", "));
  const bad = probe.headHeights.filter((h) => h < minTouch || h > maxDesktop);
  check(`${label}: header control heights ${minTouch}–${maxDesktop}px`, bad.length === 0, probe.headHeights.join("/"));
}

const clickText = (text, scope = "main") =>
  evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(`${scope} button, ${scope} a, ${scope} [role=menuitem]`)})].find((node) => node.textContent.trim().startsWith(${JSON.stringify(text)})); if (!el) throw new Error("missing ${text}"); el.focus(); el.click(); return true; })()`).then(() => sleep(300));
const active = () => evaluate(`(() => { const el = document.activeElement; return { tag: el?.tagName, role: el?.getAttribute("role"), label: el?.getAttribute("aria-label") ?? el?.textContent.trim().slice(0, 40) }; })()`);
const MORE = 'main header [aria-haspopup="menu"]';
const ROW_MENU = 'main li [aria-haspopup="menu"]';
const detail = (extra = "") => `/dev/admin-exam-papers?view=detail${extra}`;

// Desktop, populated 50-question paper
await open(detail());
await layout("desktop 1440");
check("50 question rows render", (await evaluate(`document.querySelectorAll("main ol > li").length`)) === 50);
check("first row Move up disabled, last row Move down disabled", await evaluate(`(() => { const rows = document.querySelectorAll("main ol > li"); const up = rows[0].querySelector('button[value="up"]'); const down = rows[rows.length - 1].querySelector('button[value="down"]'); return up.disabled && down.disabled && !rows[1].querySelector('button[value="up"]').disabled; })()`));
check("move buttons have labels and tooltips", await evaluate(`[...document.querySelectorAll('main button[name="direction"]')].every((b) => b.getAttribute("aria-label") && b.title)`));
await shot("01-detail-desktop");
const headBefore = await evaluate(`Math.round(document.querySelector("main header").getBoundingClientRect().height)`);

await clickText("View issues");
check("View issues expands the list", await evaluate(`document.querySelector("main header [aria-controls]").getAttribute("aria-expanded") === "true" && !document.querySelector("main header ul").hidden`));
await shot("02-issues-expanded");
await clickText("Hide issues");

await evaluate(`document.querySelector(${JSON.stringify(MORE)}).focus()`);
await key("Enter");
let focus = await active();
check("More actions opens with keyboard and focuses the first item", focus.role === "menuitem", JSON.stringify(focus));
const headOpen = await evaluate(`Math.round(document.querySelector("main header").getBoundingClientRect().height)`);
check("open menu does not change header height", headOpen === headBefore, `${headBefore} → ${headOpen}`);
check("menu contains Archive and Delete", await evaluate(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].map((i) => i.textContent).join("|").includes("Archive paper") && document.querySelector('[role=menu]').textContent.includes("Delete paper")`));
await shot("03-more-actions-open");
await key("ArrowDown");
focus = await active();
check("ArrowDown moves to Delete paper", String(focus.label).startsWith("Delete paper"), JSON.stringify(focus));
await key("Escape");
focus = await active();
check("Escape closes the menu and returns focus to the trigger", focus.label?.includes("More actions") && !(await evaluate(`Boolean(document.querySelector("[role=menu]"))`)), JSON.stringify(focus));

await key("Enter");
await key("ArrowDown");
await key("Enter");
check("Delete opens a confirmation dialog", await evaluate(`document.querySelector('[role=dialog]')?.textContent.includes("Delete this paper?") && document.querySelector('[role=dialog]').textContent.includes("Its questions will remain in the Question Bank.")`));
check("dialog offers Cancel and Delete paper", await evaluate(`(() => { const t = [...document.querySelectorAll('[role=dialog] button')].map((b) => b.textContent.trim()); return t.includes("Cancel") && t.some((x) => x.endsWith("Delete paper")); })()`));
await shot("04-delete-dialog");
await key("Escape");
focus = await active();
check("closing the delete dialog returns focus to More actions", focus.label?.includes("More actions"), JSON.stringify(focus));

await evaluate(`document.querySelector(${JSON.stringify(ROW_MENU)}).focus()`);
await key("Enter");
check("row menu offers Edit source details and Remove from paper", await evaluate(`(() => { const t = document.querySelector('[role=menu]').textContent; return t.includes("Edit source details") && t.includes("Remove from paper") && t.includes("stays in the Question Bank"); })()`));
await shot("05-row-menu-open");
await key("Enter");
check("Edit source details opens a contained dialog", await evaluate(`Boolean(document.querySelector('[role=dialog] input[name="sourceNumber"]'))`));
await shot("06-source-details-dialog");
await key("Escape");
focus = await active();
check("closing the source dialog returns focus to the row menu", String(focus.label).startsWith("Actions for question 1"), JSON.stringify(focus));

await clickText("Add questions");
check("Add questions opens the picker dialog", await evaluate(`document.querySelectorAll('[role=dialog] input[type=checkbox]').length > 0`));
check("Add selected disabled until a question is chosen", await evaluate(`[...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.includes("Add selected")).disabled`));
await evaluate(`[...document.querySelectorAll('[role=dialog] input[type=checkbox]')].slice(0, 2).forEach((box) => box.click())`);
await sleep(200);
check("selected count updates", await evaluate(`document.querySelector('[role=dialog]').textContent.includes("2 selected")`));
await shot("07-add-questions-dialog");
await clickText("Add selected", '[role="dialog"]');
await sleep(1200);
check("picker closes after adding and shows a notice", await evaluate(`!document.querySelector('[role=dialog]') && document.querySelector('main [role=status]')?.textContent.includes("2 questions were added")`));
await shot("08-added-notice");

await open(detail("&tab=details"));
await layout("details tab");
check("Edit details sits in the panel header", await evaluate(`Boolean([...document.querySelectorAll("main section > div a")].find((a) => a.textContent.includes("Edit details")))`));
await shot("09-paper-details");
await open(detail("&tab=details&edit=1"));
await layout("edit details");
check("edit form keeps four fields and the More options section", await evaluate(`["subjectId","year","paperType","durationMinutes"].every((id) => document.getElementById(id)) && Boolean(document.querySelector("main details #session"))`));
await shot("10-edit-details");

await open(detail("&paper=long"));
await layout("long title desktop");
await shot("11-long-title-desktop");
await open(detail("&paper=empty"));
await layout("empty paper");
check("empty list shows an empty state", await evaluate(`document.querySelector("main").textContent.includes("No questions have been linked to this paper.")`));
await shot("12-empty-paper");
await open(detail("&paper=empty&candidates=none&add=1"));
check("empty picker shows an empty state", await evaluate(`document.querySelector('[role=dialog]')?.textContent.includes("No compatible Question Bank records")`));
await shot("13-empty-picker");
await open(detail("&paper=ready"));
check("ready paper shows no attention notice", await evaluate(`!document.querySelector("main header").textContent.includes("need attention")`));
await clickText("Publish paper");
check("publish asks to confirm the question set", await evaluate(`document.querySelector('[role=dialog]')?.textContent.includes("Confirm that all intended questions have been added.")`));
await shot("14-publish-confirm");

await open(detail("&theme=dark"));
await layout("dark desktop");
await shot("15-detail-desktop-dark");
await clickText("View issues");
await evaluate(`document.querySelector(${JSON.stringify(MORE)}).click()`);
await sleep(250);
await shot("16-dark-menu-and-issues");

await open(detail(), { width: 820, height: 1100 });
await layout("tablet 820");
await shot("17-detail-tablet");

for (const [width, extra, name] of [[390, "", "18-mobile-390"], [390, "&theme=dark", "19-mobile-390-dark"], [360, "&paper=long", "20-mobile-360-long"]]) {
  await open(detail(extra), { width, height: 844, mobile: true });
  await layout(`mobile ${width}${extra}`, { minTouch: 44, maxDesktop: 48 });
  check(`mobile ${width}: row actions sit beneath the preview`, await evaluate(`(() => { const row = document.querySelector("main ol > li"); const body = row.children[1].getBoundingClientRect(); const actions = row.children[2].getBoundingClientRect(); return actions.top >= body.bottom - 1; })()`));
  await shot(name);
}
await open(detail(), { width: 360, height: 780, mobile: true });
await evaluate(`document.querySelector(${JSON.stringify(ROW_MENU)}).click()`);
await sleep(250);
check("mobile 360: row menu stays inside the viewport", await evaluate(`(() => { const r = document.querySelector("[role=menu]").getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; })()`));
await shot("21-mobile-360-row-menu");
await key("Escape");
await clickText("Add questions");
await shot("22-mobile-360-picker");

await open("/dev/admin-exam-papers?view=new");
await layout("new paper");
await shot("23-new-paper");
await open(detail("&as=viewer"));
check("viewer sees no edit controls", await evaluate(`!document.querySelector('main header [aria-haspopup="menu"]') && !document.querySelector('main button[name="direction"]')`));
await shot("24-viewer");

const failed = results.filter((item) => !item.ok);
if (problems.length) console.log(`\nBrowser console:\n${[...new Set(problems)].join("\n")}`);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
ws.close();
cleanup();
process.exit(failed.length ? 1 : 0);
