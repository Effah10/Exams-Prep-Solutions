/**
 * Copies one hosted theory question (read-only snapshot) into the isolated
 * local Supabase stack for a manual DeepSeek auto-marking test.
 * Creates synthetic Auth users only. Does not approve an auto guide.
 * Does not write to the hosted project or .env.local.
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");

const PLAN = "55555555-5555-4555-8555-555555555555";
const PAPER = "68b00000-0000-4000-8000-0000000000d1";
const SOURCE = path.join(path.dirname(fileURLToPath(import.meta.url)), "manual-test-source.json");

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
  return (await created.json()).id;
}

function guidePointsFromSolution(solution) {
  const blocks = solution?.working_content?.blocks || solution?.extracted_content?.blocks || [];
  const points = [];
  for (const block of blocks) {
    const text = String(block?.text || "").replace(/\*\*/g, "").trim();
    if (!text || /^ways by which/i.test(text)) continue;
    const title = text.split(":")[0].trim();
    if (title.length < 4) continue;
    points.push(title);
    if (points.length >= 5) break;
  }
  return points.map((text, index) => ({ text, marks: 2, ord: index + 1 }));
}

async function main() {
  const apiUrl = required("LOCAL_SUPABASE_URL").replace(/\/$/, "");
  const serviceKey = required("LOCAL_SUPABASE_SERVICE_ROLE_KEY");
  const databaseUrl = required("LOCAL_SUPABASE_DB_URL");
  if (!apiUrl.includes("127.0.0.1") && !apiUrl.includes("localhost")) {
    throw new Error("Refusing to seed a URL that is not the local stack");
  }

  const source = JSON.parse(fs.readFileSync(SOURCE, "utf8"));
  const question = source.question;
  const subjectId = question.subject_id;
  const questionId = question.id;
  const marks = Number(source.paperLinks?.[0]?.marks || 10);
  const points = guidePointsFromSolution(source.solutions?.[0]);
  if (!points.length) throw new Error("Snapshot has no usable suggested-solution points");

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
      `insert into public.questions (
         id, subject_id, question_type, question_text, status, version, publication_history_known
       ) values ($1, $2, 'theory', $3, 'draft', 1, false)
       on conflict (id) do update set
         question_text = excluded.question_text,
         question_type = 'theory',
         subject_id = excluded.subject_id`,
      [questionId, subjectId, question.question_text],
    );

    await db.query("delete from public.theory_marking_points where question_id = $1", [questionId]);
    for (const point of points) {
      await db.query(
        `insert into public.theory_marking_points (question_id, point_text, marks, display_order)
         values ($1, $2, $3, $4)`,
        [questionId, point.text, point.marks, point.ord],
      );
    }

    // Hosted suggested-solution rows are not copied: direct inserts are blocked by
    // THEORY_STRUCTURE_WRITE_FORBIDDEN. Marking-point drafts below are taken from that
    // approved solution text so the auto-guide form can import them.

    await db.query(
      `insert into public.exam_papers (
         id, subject_id, title, exam_body, examination, year, paper_number, paper_type, country_code,
         duration_minutes, expected_question_count, question_selection_rule, status, created_by, updated_by
       ) values (
         $1, $2, 'Manual DeepSeek test — capabilities', 'WAEC', 'WASSCE', 2022, '2', 'theory', 'GH',
         30, 1, 'answer_all', 'draft', $3, $3
       ) on conflict (id) do update set title = excluded.title, updated_by = excluded.updated_by`,
      [PAPER, subjectId, markerId],
    );
    await db.query(
      `insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, marks, added_by)
       values ($1, $2, 1, 1, $3, $4)
       on conflict (paper_id, question_id) do update set marks = excluded.marks`,
      [PAPER, questionId, marks, markerId],
    );

    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [markerId]);
    await db.query("select set_config('request.jwt.claim.role', 'authenticated', true)");
    await db.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: markerId, role: "authenticated" }),
    ]);
    await db.query("set local role authenticated");
    const published = await db.query("select public.admin_publish_exam_paper($1, false) as value", [PAPER]);
    if (!published.rows[0].value?.ok) {
      throw new Error(`Publish did not succeed: ${JSON.stringify(published.rows[0].value)}`);
    }
    await db.query("reset role");

    // Fresh daily-cap window for this manual test: remove earlier local walkthrough
    // operations so THEORY_AUTO_DAILY_CAP=5 applies to the owner's submissions only.
    await db.query("delete from public.theory_auto_operations");
    await db.query("delete from public.theory_auto_jobs");

    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  } finally {
    await db.end();
  }

  console.log(
    JSON.stringify(
      {
        paperId: PAPER,
        questionId,
        marks,
        pointCount: points.length,
        points,
        markerEmail: MARKER.email,
        studentEmail: STUDENT.email,
        questionPath: `/admin/questions/${questionId}`,
        markingQueuePath: "/admin/theory-marking",
        examsPath: "/student/exams",
        markingGuideMissingOnHost: true,
        draftedPointsFromSuggestedSolution: true,
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "seed-manual-deepseek failed");
  process.exit(1);
});
