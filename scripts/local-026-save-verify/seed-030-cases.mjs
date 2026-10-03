/**
 * Seeds the publication cases for the Exam Papers flow against the running harness database.
 *   node scripts/local-026-save-verify/seed-030-cases.mjs
 *
 * Paper A: 50 valid reviewed drafts, expected count 1, so the expected-count control can be
 *          corrected to 50 and the paper published in one action.
 * Paper B: 10 members where 3 carry real problems, so publication stays blocked with reasons.
 */
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const deps = path.resolve(__dirname, "..", "local-016-ticket-reads-verify");
const pg = createRequire(path.join(deps, "package.json"))("pg");

const id = (n) => `23000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const EDITOR = id(2);
const SUBJECT = "44444444-4444-4444-8444-444444444444";
const PAPER_A = id(700);
const BATCH_A = id(701);
const PAPER_B = id(750);
const BATCH_B = id(751);
const url = `postgres://postgres:postgres@127.0.0.1:55457/eps_026`;

const OPTIONS = [
  ["A", "Litigation"],
  ["B", "Arbitration"],
  ["C", "Mediation"],
  ["D", "Negotiation"],
];

async function internal(db, run) {
  await db.query("begin");
  await db.query(`select set_config('eps.import_item_internal', '1', true)`);
  try {
    await run();
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}

async function addQuestion(db, { questionId, text, explanation, correctLabels }) {
  await db.query(
    `insert into public.questions (id, subject_id, question_type, question_text, explanation, status)
     values ($1, $2, 'objective', $3, $4, 'draft')`,
    [questionId, SUBJECT, text, explanation],
  );
  for (const [index, [label, body]] of OPTIONS.entries()) {
    await db.query(
      `insert into public.question_options (question_id, option_label, option_text, is_correct, display_order)
       values ($1, $2, $3, $4, $5)`,
      [questionId, label, body, correctLabels.includes(label), index + 1],
    );
  }
}

async function addMember(db, paperId, questionId, position) {
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, source_number, source_label, display_order, added_by)
     values ($1, $2, $3, $4, $3, $5)`,
    [paperId, questionId, position, `${position}.`, EDITOR],
  );
}

async function addItem(db, { itemId, batchId, sequence, questionId, confirmed = true, state = "saved", warnings = [] }) {
  await internal(db, async () => {
    await db.query(
      `insert into public.import_batch_items (
         id, batch_id, sequence, source_number, extracted, working, answer_confirmed, review_state,
         saved_question_id, warnings, resolved_warnings
       ) values ($1,$2,$3,$3,'{}'::jsonb,'{}'::jsonb,$4,$5,$6,$7::jsonb,'[]'::jsonb)`,
      [itemId, batchId, sequence, confirmed, state, questionId, JSON.stringify(warnings)],
    );
  });
}

async function main() {
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    await internal(db, async () => {
      await db.query(`delete from public.import_batch_items where batch_id = any($1::uuid[])`, [[BATCH_A, BATCH_B]]);
    });
    await db.query(`delete from public.import_batches where id = any($1::uuid[])`, [[BATCH_A, BATCH_B]]);
    await db.query(`delete from public.exam_paper_questions where paper_id = any($1::uuid[])`, [[PAPER_A, PAPER_B]]);
    await db.query(`delete from public.exam_papers where id = any($1::uuid[])`, [[PAPER_A, PAPER_B]]);
    await db.query(`delete from public.questions where id >= $1::uuid and id <= $2::uuid`, [id(7000), id(7999)]);

    // Paper A — complete, with the expected count deliberately left at 1.
    await db.query(
      `insert into public.exam_papers (
         id, subject_id, title, exam_body, examination, year, paper_number, paper_type,
         expected_question_count, duration_minutes, status, created_by, updated_by
       ) values ($1, $2, 'Social Studies · 2022 · Objective', 'WAEC', 'WASSCE', 2022, '1', 'objective', 1, 60, 'draft', $3, $3)`,
      [PAPER_A, SUBJECT, EDITOR],
    );
    await db.query(
      `insert into public.import_batches (id, created_by, status, source_filename, source_bytes, source_sha256, exam_paper_id, summary)
       values ($1, $2, 'in_review', 'publication-a.docx', 1200, $3, $4, '{"questions":50}'::jsonb)`,
      [BATCH_A, EDITOR, "7".repeat(64), PAPER_A],
    );
    for (let n = 1; n <= 50; n += 1) {
      const questionId = id(7000 + n);
      await addQuestion(db, {
        questionId,
        text: `Reviewed draft question ${n}: which measure settles quarrels in a community?`,
        explanation: "Arbitration settles disputes without going to court.",
        correctLabels: ["B"],
      });
      await addMember(db, PAPER_A, questionId, n);
      await addItem(db, { itemId: id(7100 + n), batchId: BATCH_A, sequence: n, questionId });
    }

    // Paper B — three genuine problems among ten members.
    await db.query(
      `insert into public.exam_papers (
         id, subject_id, title, exam_body, examination, year, paper_number, paper_type,
         expected_question_count, duration_minutes, status, created_by, updated_by
       ) values ($1, $2, 'Social Studies · 2021 · Objective', 'WAEC', 'WASSCE', 2021, '2', 'objective', 10, 45, 'draft', $3, $3)`,
      [PAPER_B, SUBJECT, EDITOR],
    );
    await db.query(
      `insert into public.import_batches (id, created_by, status, source_filename, source_bytes, source_sha256, exam_paper_id, summary)
       values ($1, $2, 'in_review', 'publication-b.docx', 900, $3, $4, '{"questions":10}'::jsonb)`,
      [BATCH_B, EDITOR, "8".repeat(64), PAPER_B],
    );
    for (let n = 1; n <= 10; n += 1) {
      const questionId = id(7300 + n);
      await addQuestion(db, {
        questionId,
        text: `Paper B question ${n}: which measure settles quarrels in a community?`,
        explanation: n === 3 ? null : "Arbitration settles disputes without going to court.",
        correctLabels: n === 6 ? ["B", "C"] : ["B"],
      });
      await addMember(db, PAPER_B, questionId, n);
      await addItem(db, {
        itemId: id(7400 + n),
        batchId: BATCH_B,
        sequence: n,
        questionId,
        confirmed: n !== 9,
      });
    }

    const [a, b] = await Promise.all([
      db.query(`select public.exam_paper_publication_check($1::uuid) as value`, [PAPER_A]),
      db.query(`select public.exam_paper_publication_check($1::uuid) as value`, [PAPER_B]),
    ]);
    console.log("PAPER_A", PAPER_A);
    console.log(JSON.stringify({ ...a.rows[0].value, draftQuestionIds: a.rows[0].value.draftQuestionIds.length }, null, 1));
    console.log("PAPER_B", PAPER_B);
    console.log(JSON.stringify({ ...b.rows[0].value, draftQuestionIds: b.rows[0].value.draftQuestionIds.length }, null, 1));
  } finally {
    await db.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
