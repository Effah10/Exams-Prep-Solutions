/**
 * Extra local papers for missing-guide and partial-credit checks.
 * Requires LOCAL_SUPABASE_* from the running stack. Does not touch hosted config.
 */
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");

const SUBJECT = "44444444-4444-4444-8444-444444444444";
const Q_GUIDED = "68b00000-0000-4000-8000-000000000020";
const Q_MISSING = "68b00000-0000-4000-8000-000000000021";
const PAPER_PARTIAL = "68b00000-0000-4000-8000-000000000012";
const PAPER_MISSING = "68b00000-0000-4000-8000-000000000011";

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

async function main() {
  const apiUrl = required("LOCAL_SUPABASE_URL").replace(/\/$/, "");
  if (!apiUrl.includes("127.0.0.1") && !apiUrl.includes("localhost")) {
    throw new Error("Refusing a non-local URL");
  }
  const db = new pg.Client({ connectionString: required("LOCAL_SUPABASE_DB_URL") });
  await db.connect();
  try {
    const marker = (await db.query("select id from public.profiles where role = 'admin' order by created_at limit 1")).rows[0];
    if (!marker) throw new Error("local admin missing");
    await db.query("begin");
    await db.query(
      `insert into public.questions (id, subject_id, question_type, question_text, status)
       values ($1, $2, 'theory', 'SYNTHETIC: question without a guide.', 'draft')
       on conflict (id) do nothing`,
      [Q_MISSING, SUBJECT],
    );
    for (const [paperId, title, paperNumber, questionId] of [
      [PAPER_PARTIAL, "Synthetic partial-credit paper", "2A", Q_GUIDED],
      [PAPER_MISSING, "Synthetic missing-guide paper", "2B", Q_MISSING],
    ]) {
      await db.query(
        `insert into public.exam_papers (
           id, subject_id, title, exam_body, examination, year, paper_number, paper_type, country_code,
           duration_minutes, expected_question_count, question_selection_rule, status, created_by, updated_by
         ) values ($1, $2, $3, 'WAEC', 'WASSCE', 2019, $4, 'theory', 'GH', 30, 1, 'answer_all', 'draft', $5, $5)
         on conflict (id) do nothing`,
        [paperId, SUBJECT, title, paperNumber, marker.id],
      );
      await db.query(
        `insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, marks, added_by)
         select $1, $2, 1, 1, 4, $3
         where not exists (select 1 from public.exam_paper_questions where paper_id = $1 and question_id = $2)`,
        [paperId, questionId, marker.id],
      );
      await db.query("select set_config('request.jwt.claim.sub', $1, true)", [marker.id]);
      await db.query("select set_config('request.jwt.claim.role', 'authenticated', true)");
      await db.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ sub: marker.id, role: "authenticated" }),
      ]);
      await db.query("set local role authenticated");
      const published = await db.query("select public.admin_publish_exam_paper($1, false) as value", [paperId]);
      if (!published.rows[0].value?.ok) {
        throw new Error(`Publish failed for ${paperId}: ${JSON.stringify(published.rows[0].value)}`);
      }
      await db.query("reset role");
    }
    await db.query("commit");
    console.log(JSON.stringify({ paperPartial: PAPER_PARTIAL, paperMissing: PAPER_MISSING, questionMissing: Q_MISSING }));
  } catch (error) {
    await db.query("rollback");
    throw error;
  } finally {
    await db.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "seed-extra failed");
  process.exit(1);
});
