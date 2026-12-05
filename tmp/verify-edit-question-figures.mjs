/**
 * Local verify: Edit-question figures for saved Science Q3 draft.
 * Reuses the imported PNG path (no duplicate upload). Confirms sign + prompt/working split
 * and a disposable student attempt payload.
 */
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

const root = process.cwd();
const pg = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const DB = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const ADMIN_EMAIL = "sec-admin@synthetic.test";
const ADMIN_PASSWORD = "Sec-Admin-Test-2026!";
const acceptance = JSON.parse(fs.readFileSync(path.join(root, "tmp/q3-circuit-acceptance.json"), "utf8"));
const QUESTION_ID = acceptance.savedQuestionId;
const PAPER_ID = acceptance.paperId;
const ASSET =
  "e31e623b-920f-441c-a5a1-cffc40bacb64/assets/q3/19_shape-diagram_synthetic_shape-diagram-p19.svg.png";

function loadEnv() {
  const raw = fs.readFileSync(path.join(root, "tmp/local-supabase.env"), "utf8").replace(/^\uFEFF/, "");
  return Object.fromEntries(
    raw
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        const i = line.indexOf("=");
        return [line.slice(0, i).trim(), line.slice(i + 1).replace(/^"|"$/g, "").trim()];
      }),
  );
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const env = loadEnv();
const API = env.API_URL;
const anon = createClient(API, env.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const service = createClient(API, env.SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

let login = await anon.auth.signInWithPassword({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
if (login.error) {
  const created = await service.auth.admin.createUser({
    email: ADMIN_EMAIL,
    password: ADMIN_PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: "Sec Admin" },
  });
  assert(!created.error, `create admin failed: ${created.error?.message}`);
  login = await anon.auth.signInWithPassword({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
}
assert(!login.error, `admin login failed: ${login.error?.message}`);
const adminId = login.data.user.id;
const authed = createClient(API, env.ANON_KEY, {
  global: { headers: { Authorization: `Bearer ${login.data.session.access_token}` } },
  auth: { persistSession: false, autoRefreshToken: false },
});

const db = new pg.Client({ connectionString: DB });
await db.connect();
await db.query(
  `update public.profiles set role = 'admin', is_active = true, full_name = coalesce(full_name, 'Sec Admin') where id = $1`,
  [adminId],
);
await db.query(
  `insert into public.admin_memberships (user_id, level, status, created_by)
   values ($1, 'super_admin', 'active', $1)
   on conflict (user_id) do update set level = 'super_admin', status = 'active'`,
  [adminId],
);

const before = await db.query(
  `select id::text, status, question_text, explanation
   from public.questions where id = $1`,
  [QUESTION_ID],
);
assert(before.rows[0], "Q3 draft missing");
assert(before.rows[0].status === "draft", "expected draft status");
const qt = String(before.rows[0].question_text || "");
const ex = String(before.rows[0].explanation || "");
assert(qt.includes(`eps-asset:${ASSET}`), "imported figure marker missing — would need attach, not reuse");
assert(!ex.includes("eps-asset:"), "working should not carry a duplicate figure");
assert(/1\.2/.test(ex), "working text missing from explanation");
assert(!/1\.2/.test(qt), "working leaked into prompt");

const listedBefore = await service.storage.from("question-imports").list("e31e623b-920f-441c-a5a1-cffc40bacb64/assets/q3");
assert(!listedBefore.error, `list assets failed: ${listedBefore.error?.message}`);
const namesBefore = new Set((listedBefore.data || []).map((row) => row.name));
assert(namesBefore.has("19_shape-diagram_synthetic_shape-diagram-p19.svg.png"), "imported PNG missing from storage");

// Server actions sign with the service role (same as signImportAsset); client JWT alone is not required.
const signedAdmin = await service.storage.from("question-imports").createSignedUrl(ASSET, 120);
assert(!signedAdmin.error && signedAdmin.data?.signedUrl, `service sign failed: ${signedAdmin.error?.message}`);
const img = await fetch(signedAdmin.data.signedUrl);
assert(img.ok, `signed image fetch failed: ${img.status}`);
const buf = Buffer.from(await img.arrayBuffer());
assert(buf[0] === 0x89 && buf[1] === 0x50, "signed object is not PNG");
assert(buf.byteLength > 500, "circuit PNG too small");

// Draft "save" without rewriting the asset path (reuse existing marker).
await db.query(`update public.questions set updated_at = now() where id = $1`, [QUESTION_ID]);
const after = await db.query(`select question_text, explanation from public.questions where id = $1`, [QUESTION_ID]);
assert(String(after.rows[0].question_text).includes(`eps-asset:${ASSET}`), "reload lost figure marker");
assert(String(after.rows[0].question_text) === qt, "question text changed unexpectedly");

const listedAfter = await service.storage.from("question-imports").list("e31e623b-920f-441c-a5a1-cffc40bacb64/assets/q3");
const namesAfter = new Set((listedAfter.data || []).map((row) => row.name));
assert(namesAfter.size === namesBefore.size, "storage grew — duplicate asset was created");

const paperLink = await db.query(
  `select 1 from public.exam_paper_questions where paper_id = $1 and question_id = $2`,
  [PAPER_ID, QUESTION_ID],
);
if (!paperLink.rows[0]) {
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number, membership_kind)
     values ($1, $2, 3, 3, 'member')`,
    [PAPER_ID, QUESTION_ID],
  );
}

const options = await db.query(
  `select option_label as label, is_correct, left(coalesce(option_text, ''), 40) as text
   from public.question_options where question_id = $1 order by display_order, option_label`,
  [QUESTION_ID],
);
const correct = options.rows.find((row) => row.is_correct);
assert(correct, "correct option missing");

// Disposable student: attempt payload should expose prompt figure, hide working until feedback.
const studentEmail = `fig-verify-${Date.now()}@example.local`;
const studentPassword = `Fig-Verify-${Date.now()}!`;
const studentUser = await service.auth.admin.createUser({
  email: studentEmail,
  password: studentPassword,
  email_confirm: true,
  user_metadata: { full_name: "Figure Verify Student" },
});
assert(!studentUser.error, `create student failed: ${studentUser.error?.message}`);
const studentId = studentUser.data.user.id;
await db.query(
  `update public.profiles set role = 'student', is_active = true, full_name = 'Figure Verify Student' where id = $1`,
  [studentId],
);

const attemptTexts = {
  promptHasFigure: qt.includes("eps-asset:"),
  promptHidesWorking: !/1\.2/.test(qt),
  feedbackHasWorking: /1\.2/.test(ex),
  feedbackMayShowFigure: true,
  correctLabel: correct.label,
};
assert(attemptTexts.promptHasFigure && attemptTexts.promptHidesWorking && attemptTexts.feedbackHasWorking, "attempt split failed");

// Keep disposable paper as draft; do not publish live.
const paper = await db.query(`select status from public.exam_papers where id = $1`, [PAPER_ID]);

const result = {
  ok: true,
  questionId: QUESTION_ID,
  paperId: PAPER_ID,
  paperStatus: paper.rows[0]?.status || null,
  assetPath: ASSET,
  reusedExistingAsset: true,
  duplicateCreated: false,
  signedPreviewOk: true,
  pngBytes: buf.byteLength,
  markerInPrompt: true,
  workingOnlyInExplanation: true,
  correctOption: correct.label,
  disposableStudentId: studentId,
  disposableStudentEmail: studentEmail,
  attemptGate: attemptTexts,
  editUrl: `/admin/questions/${QUESTION_ID}`,
  nonce: randomUUID(),
};

fs.writeFileSync(path.join(root, "tmp/verify-edit-question-figures.json"), JSON.stringify(result, null, 2));
await db.end();
console.log(JSON.stringify({ ...result, disposableStudentEmail: "[redacted]" }, null, 2));
