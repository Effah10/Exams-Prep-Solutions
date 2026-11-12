/**
 * Authenticated unread badge path 2→1→0 with delayed theory, using the same RPCs
 * the Progress nav badge uses. Marks viewed like celebration dismiss / results open.
 */
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const apiUrl = "http://127.0.0.1:55430";
const databaseUrl = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const anonKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";

const results = [];
function check(name, condition, detail) {
  results.push({ name, ok: Boolean(condition), detail: detail ?? null });
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${!condition && detail ? ` — ${JSON.stringify(detail)}` : ""}`);
}

const auth = createClient(apiUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
const login = await auth.auth.signInWithPassword({
  email: "sec-student-a@synthetic.test",
  password: "Sec-Student-A-2026!",
});
check("student_login", !login.error, { error: login.error?.message });
const token = login.data.session.access_token;
const studentId = login.data.user.id;
const student = createClient(apiUrl, anonKey, {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { headers: { Authorization: `Bearer ${token}` } },
});

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
try {
  const attempts = (
    await db.query(
      `select id::text, paper_snapshot->>'title' as title
       from public.exam_attempts
       where student_id=$1 and paper_snapshot->>'title' like '095-badge-%'
       order by paper_snapshot->>'title'`,
      [studentId],
    )
  ).rows;
  const a = attempts.find((row) => row.title === "095-badge-a")?.id;
  const b = attempts.find((row) => row.title === "095-badge-b")?.id;
  const theory = attempts.find((row) => row.title === "095-badge-theory")?.id;
  check("badge_attempts_present", Boolean(a && b && theory), { attempts });

  const count0 = await student.rpc("student_unread_result_count");
  check("badge_starts_at_2", !count0.error && Number(count0.data) === 2, { data: count0.data, error: count0.error?.message });

  // Progress visit must not clear — simulate by re-reading only.
  const countVisit = await student.rpc("student_unread_result_count");
  check("progress_visit_keeps_2", Number(countVisit.data) === 2, { data: countVisit.data });

  const markA = await student.rpc("student_mark_result_viewed", { p_attempt_id: a });
  check("celebration_ack_marks_first", !markA.error && markA.data?.ok === true, markA.data ?? markA.error);
  const count1 = await student.rpc("student_unread_result_count");
  check("badge_2_to_1", Number(count1.data) === 1, { data: count1.data });

  const markB = await student.rpc("student_mark_result_viewed", { p_attempt_id: b });
  check("celebration_ack_marks_second", !markB.error && markB.data?.ok === true, markB.data ?? markB.error);
  const count2 = await student.rpc("student_unread_result_count");
  check("badge_1_to_0", Number(count2.data) === 0, { data: count2.data });

  await db.query(
    `update public.theory_assessments
     set status='marked', awarded_total=12, maximum_total=40, percentage=30, assessed_by=$2, assessed_at=clock_timestamp()
     where attempt_id=$1`,
    [theory, studentId],
  );
  const count3 = await student.rpc("student_unread_result_count");
  check("delayed_theory_release_to_1", Number(count3.data) === 1, { data: count3.data });

  const markT = await student.rpc("student_mark_result_viewed", { p_attempt_id: theory });
  check("theory_result_ack", !markT.error && markT.data?.ok === true, markT.data ?? markT.error);
  const count4 = await student.rpc("student_unread_result_count");
  check("badge_back_to_0", Number(count4.data) === 0, { data: count4.data });
} finally {
  await db.end();
  await auth.auth.signOut().catch(() => {});
}

const failed = results.filter((item) => !item.ok);
console.log(JSON.stringify({ ok: failed.length === 0, failed, results }, null, 2));
process.exit(failed.length ? 1 : 0);
