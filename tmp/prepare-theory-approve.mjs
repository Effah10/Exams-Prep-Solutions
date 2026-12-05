/** Pick a theory member on Economics Mixed and ensure it has an imported-style answer ready for UI approve. */
import { createRequire } from "node:module";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const DB = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const API = "http://127.0.0.1:55430";
const SERVICE =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";
const ANON =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const PAPER = "a4f0c1b6-30ca-47bc-bc7c-39aac42348f2";

const db = new pg.Client({ connectionString: DB });
await db.connect();

const admin = (
  await db.query(
    `select u.id::text, u.email from auth.users u
     join admin_memberships m on m.user_id = u.id
     where m.status = 'active' and m.level = 'super_admin'
     order by m.created_at limit 1`,
  )
).rows[0];

const row = (
  await db.query(
    `select epq.question_id::text, epq.source_number, q.model_answer, q.updated_at::text,
            (select count(*)::int from theory_marking_points tmp where tmp.question_id = q.id) as points
     from exam_paper_questions epq
     join questions q on q.id = epq.question_id
     where epq.paper_id = $1 and coalesce(epq.membership_kind,'theory') = 'theory'
     order by epq.source_number
     limit 1`,
    [PAPER],
  )
).rows[0];

if (!row) throw new Error("no theory member");

// Clear staff marks so UI must approve; keep/seed a model answer for the form
await db.query(`delete from theory_marking_points where question_id = $1`, [row.question_id]);
await db.query(
  `update questions
   set model_answer = coalesce(nullif(trim(model_answer), ''), $2),
       updated_at = now()
   where id = $1
   returning updated_at::text`,
  [row.question_id, "A production possibility curve shows maximum output combinations of two goods with fixed resources."],
);

const refreshed = (
  await db.query(
    `select q.id::text as question_id, q.model_answer, q.updated_at::text,
            (select count(*)::int from theory_marking_points tmp where tmp.question_id = q.id) as points
     from questions q where q.id = $1`,
    [row.question_id],
  )
).rows[0];

const service = createClient(API, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
const tempPass = `Local-Ui-${Date.now()}!`;
await service.auth.admin.updateUserById(admin.id, { password: tempPass });

const out = {
  paperId: PAPER,
  questionId: refreshed.question_id,
  sourceNumber: row.source_number,
  modelAnswer: refreshed.model_answer,
  pointsBefore: refreshed.points,
  adminEmail: admin.email,
  adminPassword: tempPass,
  apiUrl: API,
  anonKey: ANON,
};
console.log(JSON.stringify(out, null, 2));
await db.end();
