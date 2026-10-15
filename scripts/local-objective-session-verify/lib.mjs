import { createRequire } from "node:module";
import path from "node:path";
import { connect, ID, repoRoot, rpc, STUDENT_NAME } from "./fixture.mjs";

const playwright = createRequire(path.join(repoRoot, "scripts", "local-023-browser", "package.json"))("playwright-core");

export const BASE = process.env.EPS_OBJ_BASE_URL ?? "http://localhost:3049";
export const SHIM = `http://127.0.0.1:${process.env.EPS_OBJ_SHIM_PORT ?? 54491}`;
const COOKIE_NAME = `sb-${new URL(SHIM).hostname.split(".")[0]}-auth-token`;

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const rid = () => crypto.randomUUID();

export async function shim(pathname, body) {
  const response = await fetch(`${SHIM}${pathname}`, body === undefined ? undefined : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return response.json();
}

export function sessionCookie(userId = ID.student) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const user = {
    id: userId,
    aud: "authenticated",
    role: "authenticated",
    email: "ama@example.test",
    app_metadata: { provider: "email", providers: ["email"] },
    user_metadata: { full_name: STUDENT_NAME },
    created_at: "2026-01-01T00:00:00.000Z",
  };
  const accessToken = `${encode({ alg: "none", typ: "JWT" })}.${encode({
    iss: "eps-local-shim",
    sub: userId,
    email: user.email,
    name: STUDENT_NAME,
    role: "authenticated",
    aud: "authenticated",
    iat: now,
    exp: now + 86400,
  })}.local`;
  const session = { access_token: accessToken, token_type: "bearer", expires_in: 86400, expires_at: now + 86400, refresh_token: "local-refresh", user };
  return { name: COOKIE_NAME, value: `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`, url: BASE };
}

export async function openBrowser({ width = 1280, height = 900 } = {}) {
  const browser = await playwright.chromium.launch({ channel: "chrome", headless: true });
  const context = await browser.newContext({ viewport: { width, height } });
  await context.addCookies([sessionCookie()]);
  const page = await context.newPage();
  const consoleErrors = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(error.message));
  return { browser, context, page, consoleErrors };
}

let dbClient;
export async function db() {
  dbClient ??= await connect();
  return dbClient;
}
export async function closeDb() {
  await dbClient?.end().catch(() => {});
  dbClient = undefined;
}

/** Finishes any in-progress attempt so the next start is fresh. */
export async function closeOpenAttempts() {
  const client = await db();
  const { rows } = await client.query(`select id from public.exam_attempts where student_id = $1 and status = 'in_progress'`, [ID.student]);
  for (const { id } of rows) {
    for (const fn of ["student_learning_submit", "student_mock_submit", "student_submit_objective_practice"]) {
      const out = await rpc(client, ID.student, fn, [id]);
      if (out.ok) break;
    }
  }
}

export async function startPastPaper() {
  await closeOpenAttempts();
  const out = await rpc(await db(), ID.student, "student_start_past_paper", [ID.paper, rid()]);
  if (!out.ok) throw new Error(`start past paper: ${out.error}`);
  return out.data;
}

export async function startMock(feedbackMode, { untimed = true, durationMinutes = null, count = 5 } = {}) {
  await closeOpenAttempts();
  const out = await rpc(await db(), ID.student, "student_start_mock", [ID.maths, count, "mixed", feedbackMode, untimed, durationMinutes, rid()]);
  if (!out.ok || out.data.ok === false) throw new Error(`start mock: ${out.error ?? JSON.stringify(out.data)}`);
  return out.data.session;
}

export async function startLearn(count = 5) {
  await closeOpenAttempts();
  const out = await rpc(await db(), ID.student, "student_start_objective_practice", [ID.maths, ID.topic, count, rid()]);
  if (!out.ok) throw new Error(`start learn: ${out.error}`);
  return out.data;
}

export async function storedSelections(attemptId) {
  const { rows } = await (await db()).query(
    `select aq.display_order as n, aa.selection_snapshot ->> 'optionId' as option_id, aa.selection_revision::int as revision
       from public.attempt_questions aq left join public.attempt_answers aa on aa.attempt_question_id = aq.id
      where aq.attempt_id = $1 order by aq.display_order`,
    [attemptId],
  );
  return rows;
}

export async function attemptRow(attemptId) {
  const { rows } = await (await db()).query(`select status, submission_reason, expires_at from public.exam_attempts where id = $1`, [attemptId]);
  return rows[0];
}

export function summariseLog(log, since = 0) {
  return log.filter((entry) => entry.start >= since).map((entry) => `${entry.kind}${entry.name ? `:${entry.name}` : ""} ${entry.ms ?? "?"}ms`);
}
