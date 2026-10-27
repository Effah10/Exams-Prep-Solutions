/**
 * Synthetic local Auth users and one theory paper for the isolated walkthrough.
 * Reads the local Supabase URL, service role and database URL from the process
 * environment. It does not read .env.local and it does not approve a guide.
 *
 *   node scripts/local-supabase-walkthrough/seed.mjs
 */
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");

const SUBJECT = "44444444-4444-4444-8444-444444444444";
const PLAN = "55555555-5555-4555-8555-555555555555";
const PAPER = "68b00000-0000-4000-8000-000000000010";
const QUESTION = "68b00000-0000-4000-8000-000000000020";

const MARKER = {
  email: "local-marker@synthetic.test",
  password: "Local-Marker-068!",
  name: "Local Marker",
};
const STUDENT = {
  email: "local-student@synthetic.test",
  password: "Local-Student-068!",
  name: "Local Student",
};

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

async function ensureUser(apiUrl, serviceKey, account) {
  const listed = await fetch(`${apiUrl}/auth/v1/admin/users?page=1&per_page=200`, {
    headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}` },
  });
  if (!listed.ok) throw new Error(`Auth list failed (${listed.status})`);
  const body = await listed.json();
  const existing = (body.users ?? []).find((user) => user.email === account.email);
  if (existing) return existing.id;
  const created = await fetch(`${apiUrl}/auth/v1/admin/users`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      authorization: `Bearer ${serviceKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      email: account.email,
      password: account.password,
      email_confirm: true,
      user_metadata: { full_name: account.name },
    }),
  });
  if (!created.ok) throw new Error(`Auth create failed for ${account.email} (${created.status})`);
  const user = await created.json();
  return user.id;
}

async function main() {
  const apiUrl = required("LOCAL_SUPABASE_URL").replace(/\/$/, "");
  const serviceKey = required("LOCAL_SUPABASE_SERVICE_ROLE_KEY");
  const databaseUrl = required("LOCAL_SUPABASE_DB_URL");
  if (!apiUrl.includes("127.0.0.1") && !apiUrl.includes("localhost")) {
    throw new Error("Refusing to seed a URL that is not the local stack");
  }

  const markerId = await ensureUser(apiUrl, serviceKey, MARKER);
  const studentId = await ensureUser(apiUrl, serviceKey, STUDENT);
  const db = new pg.Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    await db.query("begin");
    await db.query(
      "update public.profiles set full_name = $2, role = 'admin', is_active = true where id = $1",
      [markerId, MARKER.name],
    );
    await db.query(
      "update public.profiles set full_name = $2, role = 'student', is_active = true, country_code = 'GH', phone = '+233200000068' where id = $1",
      [studentId, STUDENT.name],
    );
    const membership = await db.query("select 1 from public.admin_memberships where user_id = $1", [markerId]);
    if (membership.rowCount === 0) {
      await db.query("select public.admin_bootstrap_membership($1, 'super_admin')", [markerId]);
    }
    await db.query(
      `insert into public.subscriptions (student_id, plan_id, status, source, starts_at, expires_at)
       select $1, $2, 'trial', 'trial', now() - interval '1 day', now() + interval '14 days'
       where not exists (
         select 1 from public.subscriptions
         where student_id = $1 and status in ('trial', 'active') and expires_at > now()
       )`,
      [studentId, PLAN],
    );
    await db.query(
      `insert into public.questions (id, subject_id, question_type, question_text, status)
       values ($1, $2, 'theory', 'SYNTHETIC: give two health reasons.', 'draft')
       on conflict (id) do nothing`,
      [QUESTION, SUBJECT],
    );
    await db.query(
      `insert into public.theory_marking_points (question_id, point_text, marks, display_order)
       select $1, item.text, item.marks, item.ord
       from (values
         ('Too few hospitals and clinics', 2::numeric, 1),
         ('Shortage of trained health workers', 2::numeric, 2)
       ) as item(text, marks, ord)
       where not exists (select 1 from public.theory_marking_points where question_id = $1)`,
      [QUESTION],
    );
    await db.query(
      `insert into public.exam_papers (
         id, subject_id, title, exam_body, examination, year, paper_number, paper_type, country_code,
         duration_minutes, expected_question_count, question_selection_rule, status, created_by, updated_by
       ) values (
         $1, $2, 'Synthetic local theory paper', 'WAEC', 'WASSCE', 2019, '2', 'theory', 'GH',
         30, 1, 'answer_all', 'draft', $3, $3
       ) on conflict (id) do nothing`,
      [PAPER, SUBJECT, markerId],
    );
    await db.query(
      `insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, marks, added_by)
       values ($1, $2, 1, 1, 4, $3)
       on conflict (paper_id, question_id) do nothing`,
      [PAPER, QUESTION, markerId],
    );
    const paper = await db.query("select status from public.exam_papers where id = $1", [PAPER]);
    if (paper.rows[0]?.status !== "published") {
      await db.query("select set_config('request.jwt.claim.sub', $1, true)", [markerId]);
      await db.query("select set_config('request.jwt.claim.role', 'authenticated', true)");
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: markerId, role: "authenticated" })]);
      await db.query("set local role authenticated");
      const published = await db.query("select public.admin_publish_exam_paper($1, false) as value", [PAPER]);
      const value = published.rows[0].value;
      if (!value?.ok) throw new Error(`Publish did not succeed: ${JSON.stringify(value)}`);
    }
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  } finally {
    await db.end();
  }

  console.log(JSON.stringify({
    paperId: PAPER,
    questionId: QUESTION,
    markerEmail: MARKER.email,
    studentEmail: STUDENT.email,
    questionPath: `/admin/questions/${QUESTION}`,
    examsPath: "/student/exams",
  }));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "seed failed");
  process.exit(1);
});
