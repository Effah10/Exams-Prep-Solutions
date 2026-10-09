/**
 * Concurrent edit versus publish.
 * A review that invalidates or unconfirms a question while publication is waiting
 * on that question's lock must make publication fail, and every status must stay draft.
 *
 *   node scripts/local-026-save-verify/test-030-concurrent-publish.mjs
 */
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const deps = path.resolve(__dirname, "..", "local-016-ticket-reads-verify");
const pg = createRequire(path.join(deps, "package.json"))("pg");

const url = "postgres://postgres:postgres@127.0.0.1:55457/eps_026";
const id = (n) => `23000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const EDITOR = id(2);
const SUBJECT = "44444444-4444-4444-8444-444444444444";
const PAPER = id(860);
const BATCH = id(861);
const Q1 = id(862);
const Q2 = id(863);
const Q3 = id(866);
const ITEM1 = id(864);
const ITEM2 = id(865);

function client() {
  return new pg.Client({ connectionString: url });
}

async function asEditor(db, sql, params = []) {
  await db.query("begin");
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [EDITOR]);
    await db.query("select set_config('request.jwt.claim.role', 'authenticated', true)");
    await db.query("set local role authenticated");
    const out = await db.query(sql, params);
    await db.query("commit");
    return out;
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}

async function beginEditor(db) {
  await db.query("begin");
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [EDITOR]);
  await db.query("select set_config('request.jwt.claim.role', 'authenticated', true)");
  await db.query("set local role authenticated");
}

async function statuses(db) {
  const paper = await db.query(`select status from public.exam_papers where id = $1::uuid`, [PAPER]);
  const questions = await db.query(
    `select id::text as id, status, explanation from public.questions where id = any($1::uuid[]) order by id`,
    [[Q1, Q2, Q3]],
  );
  const items = await db.query(
    `select id::text as id, answer_confirmed, review_state from public.import_batch_items where id = any($1::uuid[]) order by id`,
    [[ITEM1, ITEM2]],
  );
  return { paper: paper.rows[0].status, questions: questions.rows, items: items.rows };
}

async function seed(db) {
  await db.query("begin");
  await db.query(`select set_config('eps.import_item_internal', '1', true)`);
  await db.query(`delete from public.import_batch_items where batch_id = $1::uuid`, [BATCH]);
  await db.query("commit");
  await db.query(`delete from public.import_batches where id = $1::uuid`, [BATCH]);
  await db.query(`delete from public.exam_paper_questions where paper_id = $1::uuid`, [PAPER]);
  await db.query(`delete from public.exam_papers where id = $1::uuid`, [PAPER]);
  await db.query(`delete from public.questions where id = any($1::uuid[])`, [[Q1, Q2, Q3]]);

  await db.query(
    `insert into public.exam_papers (
       id, subject_id, title, exam_body, examination, year, paper_number, paper_type,
       expected_question_count, duration_minutes, status, created_by, updated_by
     ) values ($1, $2, 'Concurrent publish paper', 'WAEC', 'WASSCE', 2022, '3', 'objective', 2, 30, 'draft', $3, $3)`,
    [PAPER, SUBJECT, EDITOR],
  );
  for (const [questionId, text] of [
    [Q1, "Concurrent question 1"],
    [Q2, "Concurrent question 2"],
    [Q3, "Concurrent membership question"],
  ]) {
    await db.query(
      `insert into public.questions (id, subject_id, question_type, question_text, explanation, status)
       values ($1, $2, 'objective', $3, 'Arbitration settles disputes.', 'draft')`,
      [questionId, SUBJECT, text],
    );
    for (const [index, [label, body, correct]] of [
      ["A", "Litigation", false],
      ["B", "Arbitration", true],
      ["C", "Mediation", false],
      ["D", "Negotiation", false],
    ].entries()) {
      await db.query(
        `insert into public.question_options (question_id, option_label, option_text, is_correct, display_order)
         values ($1, $2, $3, $4, $5)`,
        [questionId, label, body, correct, index + 1],
      );
    }
  }
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, source_number, source_label, display_order, added_by)
     values ($1, $2, 1, '1.', 1, $4), ($1, $3, 2, '2.', 2, $4)`,
    [PAPER, Q1, Q2, EDITOR],
  );
  await db.query(
    `insert into public.import_batches (id, created_by, status, source_filename, source_bytes, source_sha256, exam_paper_id, summary)
     values ($1, $2, 'in_review', 'concurrent.docx', 40, $3, $4, '{}'::jsonb)`,
    [BATCH, EDITOR, "c".repeat(64), PAPER],
  );
  await db.query("begin");
  await db.query(`select set_config('eps.import_item_internal', '1', true)`);
  await db.query(
    `insert into public.import_batch_items (
       id, batch_id, sequence, source_number, extracted, working, answer_confirmed, review_state, saved_question_id
     ) values
       ($1, $3, 1, 1, '{}'::jsonb, '{}'::jsonb, true, 'saved', $4),
       ($2, $3, 2, 2, '{}'::jsonb, '{}'::jsonb, true, 'saved', $5)`,
    [ITEM1, ITEM2, BATCH, Q1, Q2],
  );
  await db.query("commit");
}

function assertDraft(label, state) {
  if (state.paper !== "draft") throw new Error(`${label}: paper became ${state.paper}`);
  for (const row of state.questions) {
    if (row.status !== "draft") throw new Error(`${label}: question ${row.id.slice(-4)} became ${row.status}`);
  }
}

async function race(lockAndEdit) {
  const holder = client();
  const publisher = client();
  await holder.connect();
  await publisher.connect();
  try {
    await holder.query("begin");
    await lockAndEdit.lock(holder);

    const publish = (async () => {
      await beginEditor(publisher);
      try {
        const out = await publisher.query(`select public.admin_publish_exam_paper($1::uuid, false) as value`, [PAPER]);
        await publisher.query("commit");
        return out.rows[0].value;
      } catch (error) {
        await publisher.query("rollback");
        throw error;
      }
    })();

    await new Promise((resolve) => setTimeout(resolve, 250));
    await lockAndEdit.edit(holder);
    await holder.query("commit");
    return await publish;
  } finally {
    await holder.end().catch(() => {});
    await publisher.end().catch(() => {});
  }
}

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` :: ${detail}` : ""}`);
};

const db = client();
await db.connect();
try {
  await seed(db);
  const ready = (await asEditor(db, `select public.admin_exam_paper_publication_check($1::uuid) as value`, [PAPER])).rows[0].value;
  check("seed is publishable before the race", ready.publishable === true, JSON.stringify({ drafts: ready.draftQuestionIds.length, problems: ready.problems }));

  let membershipError;
  try {
    await race({
      lock: (holder) => holder.query(`select id from public.questions where id = $1::uuid for update`, [Q2]),
      edit: async (holder) => {
        await holder.query(`select id from public.exam_papers where id = $1::uuid for update`, [PAPER]);
        await holder.query(
          `insert into public.exam_paper_questions (paper_id, question_id, source_number, source_label, display_order, added_by)
           values ($1, $2, 3, '3.', 3, $3)`,
          [PAPER, Q3, EDITOR],
        );
      },
    });
  } catch (error) {
    membershipError = error;
  }
  const afterMembershipConflict = await statuses(db);
  check(
    "membership change returns a recoverable non-retryable publication conflict",
    membershipError?.code === "P0001" && membershipError?.message?.includes("PAPER_CHANGED_DURING_PUBLISH"),
    JSON.stringify({ code: membershipError?.code, message: membershipError?.message }),
  );
  check(
    "membership conflict leaves paper and question statuses unchanged",
    afterMembershipConflict.paper === "draft" && afterMembershipConflict.questions.every((row) => row.status === "draft"),
    JSON.stringify(afterMembershipConflict),
  );
  assertDraft("membership conflict", afterMembershipConflict);
  await db.query(`delete from public.exam_paper_questions where paper_id = $1::uuid and question_id = $2::uuid`, [PAPER, Q3]);

  const emptied = await race({
    lock: (holder) => holder.query(`select id from public.questions where id = $1::uuid for update`, [Q2]),
    edit: (holder) => holder.query(`update public.questions set explanation = null where id = $1::uuid`, [Q2]),
  });
  const afterEmpty = await statuses(db);
  check(
    "publish fails when a concurrent edit clears the explanation",
    emptied.ok === false && emptied.reason === "not_publishable"
      && (emptied.check?.problems ?? []).some((problem) => problem.questionId === Q2 && problem.reasons.includes("missing_explanation")),
    JSON.stringify(emptied),
  );
  check("failed publish after a cleared explanation leaves every status as draft", afterEmpty.paper === "draft" && afterEmpty.questions.every((row) => row.status === "draft"), JSON.stringify(afterEmpty));
  assertDraft("cleared explanation", afterEmpty);

  await db.query(`update public.questions set explanation = 'Arbitration settles disputes.' where id = $1::uuid`, [Q2]);

  const unconfirmed = await race({
    lock: (holder) => holder.query(`select id from public.import_batch_items where id = $1::uuid for update`, [ITEM2]),
    edit: async (holder) => {
      await holder.query("select set_config('eps.import_item_internal', '1', true)");
      await holder.query(`update public.import_batch_items set answer_confirmed = false where id = $1::uuid`, [ITEM2]);
    },
  });
  const afterUnconfirmed = await statuses(db);
  check(
    "publish fails when a concurrent review unconfirms the answer",
    unconfirmed.ok === false && unconfirmed.reason === "not_publishable"
      && (unconfirmed.check?.problems ?? []).some((problem) => problem.questionId === Q2 && problem.reasons.includes("answer_unconfirmed")),
    JSON.stringify(unconfirmed),
  );
  check("failed publish after an unconfirm leaves every status as draft", afterUnconfirmed.paper === "draft" && afterUnconfirmed.questions.every((row) => row.status === "draft"), JSON.stringify(afterUnconfirmed));
  assertDraft("unconfirm", afterUnconfirmed);

  await db.query("begin");
  await db.query(`select set_config('eps.import_item_internal', '1', true)`);
  await db.query(`update public.import_batch_items set answer_confirmed = true where id = $1::uuid`, [ITEM2]);
  await db.query("commit");

  const published = (await asEditor(db, `select public.admin_publish_exam_paper($1::uuid, false) as value`, [PAPER])).rows[0].value;
  const afterOk = await statuses(db);
  const publishedMembers = afterOk.questions.filter((row) => row.id === Q1 || row.id === Q2);
  const unlinkedControl = afterOk.questions.find((row) => row.id === Q3);
  check(
    "a paper with valid, confirmed drafts still publishes after the races",
    published.ok === true
      && afterOk.paper === "published"
      && publishedMembers.length === 2
      && publishedMembers.every((row) => row.status === "published")
      && unlinkedControl?.status === "draft",
    JSON.stringify({ published, afterOk }),
  );
} finally {
  await db.end();
}

const failed = results.filter((row) => !row.ok).length;
console.log(`\n${results.length - failed}/${results.length} PASS`);
if (failed) process.exitCode = 1;
