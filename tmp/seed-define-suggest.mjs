/**
 * Seed a disposable one-question paper with a blank "Define opportunity cost." theory item.
 * Local Supabase only — no hosted SQL.
 */
import { createRequire } from "node:module";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });

const API = "http://127.0.0.1:55430";
const SERVICE =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";
const ANON =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";

await db.connect();
const subjectId = "0364f44b-3350-4ae9-8b02-cff04ad251ea";
const owner = (await db.query(`select id::text from auth.users where email = '083-verify-fb65b237@example.local'`))
  .rows[0]?.id;
if (!owner) throw new Error("missing local admin user");

const paper = (
  await db.query(
    `insert into exam_papers (subject_id, year, paper_type, title, status, created_by)
     values ($1, 2025, 'theory', $2, 'draft', $3)
     returning id::text`,
    [subjectId, `Define suggest probe ${Date.now()}`, owner],
  )
).rows[0];

const question = (
  await db.query(
    `insert into questions (
       subject_id, topic_id, question_type, difficulty, year, source, question_text,
       model_answer, status
     ) values (
       $1, null, 'theory', 'medium', 2025, 'local_probe',
       'Define opportunity cost.',
       null, 'draft'
     )
     returning id::text`,
    [subjectId],
  )
).rows[0];

await db.query(
  `insert into exam_paper_questions (paper_id, question_id, source_number, display_order, marks)
   values ($1, $2, 1, 1, 2)`,
  [paper.id, question.id],
);

await db.end();

const sb = createClient(API, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
const { data: auth, error: authErr } = await sb.auth.signInWithPassword({
  email: "083-verify-fb65b237@example.local",
  password: "Local-Ui-1795687639827!",
});
if (authErr) throw authErr;

console.log(
  JSON.stringify(
    {
      paperId: paper.id,
      questionId: question.id,
      url: `http://127.0.0.1:3000/admin/exam-papers/${paper.id}?tab=questions&memberFilter=attention&review=${question.id}`,
      accessToken: auth.session.access_token.slice(0, 12) + "…",
    },
    null,
    2,
  ),
);
