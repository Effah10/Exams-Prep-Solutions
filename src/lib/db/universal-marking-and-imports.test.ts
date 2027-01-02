/**
 * Local-only regression for migrations 183-185.
 * Skips unless EPS_LOCAL_DB_URL points at 127.0.0.1 / localhost.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { actAs, ADMIN_ID, DRAFT, expectError, STUDENT_ID, THEORY, withFixture, type SqlClient } from "./exam-rpc-fixture.ts";

async function one<T = Record<string, unknown>>(client: SqlClient, sql: string, params: unknown[] = []) {
  return (await client.query(sql, params)).rows[0] as T;
}

async function start(client: SqlClient, paper = THEORY) {
  await client.query("update public.exam_papers set status = 'published' where id = $1", [paper]);
  await actAs(client, STUDENT_ID);
  const started = await one<{ payload: { attemptId: string } }>(client, "select public.student_start_past_paper($1, gen_random_uuid(), null, null) as payload", [paper]);
  return started.payload.attemptId;
}

async function submitAnswered(client: SqlClient, attemptId: string) {
  const question = await one<{ id: string; key: string }>(client, "select id, question_snapshot->'nodes'->0->>'key' as key from public.attempt_questions where attempt_id = $1 order by display_order limit 1", [attemptId]);
  await client.query("select public.student_learning_save_theory_response($1, $2, $3, $4, 1)", [attemptId, question.id, question.key, "A real answer"]);
  await client.query("select public.student_learning_submit($1, null)", [attemptId]);
}

const jobs = (client: SqlClient, attemptId: string) => one<{ total: number; states: string }>(client,
  "select count(*)::int as total, string_agg(distinct status || coalesce(':' || review_reason, ''), ',') as states from public.theory_auto_jobs where attempt_id = $1", [attemptId]);

test("183: a paper without recorded marks or a model answer is still queued for AI marking", async (t) => {
  const result = await withFixture(async (client) => {
    const attemptId = await start(client);
    await submitAnswered(client, attemptId);
    assert.deepEqual(await jobs(client, attemptId), { total: 1, states: "queued" });
    await actAs(client, ADMIN_ID);
    await expectError(client, "select public.admin_ai_mark_submissions(null)", [], /./);
  });
  if (result === "skipped") t.skip("requires a disposable local database");
});

test("183: the old per-paper AI setting changes nothing", async (t) => {
  const result = await withFixture(async (client) => {
    await client.query("update public.exam_papers set ai_theory_marking = false where id = $1", [THEORY]);
    const attemptId = await start(client);
    await submitAnswered(client, attemptId);
    assert.equal((await jobs(client, attemptId)).states, "queued");
  });
  if (result === "skipped") t.skip("requires a disposable local database");
});

test("183: only administrators can ask for marking", async (t) => {
  const result = await withFixture(async (client) => {
    const attemptId = await start(client);
    await submitAnswered(client, attemptId);
    await expectError(client, "select public.admin_ai_mark_submissions($1::uuid[])", [[attemptId]], /FORBIDDEN/);
  });
  if (result === "skipped") t.skip("requires a disposable local database");
});

async function withImport(client: SqlClient, kind = "objective") {
  const batch = await one<{ id: string; status: string }>(client,
    `insert into public.import_batches(exam_paper_id, source_filename, source_sha256, source_bytes, status, created_by)
     select id, 'paper.docx', repeat('a', 64), 100, 'in_review', $2 from public.exam_papers where id = $1 returning id, status::text`, [DRAFT, ADMIN_ID]);
  await client.query("select set_config('eps.import_item_internal', '1', true)");
  const section = kind === "theory"
    ? (await one<{ id: string }>(client, "insert into public.import_batch_sections(batch_id, kind, ordinal, exam_paper_id) values ($1, 'theory', 1, $2) returning id", [batch.id, DRAFT])).id
    : null;
  const item = await one<{ id: string; updated_at: string }>(client,
    `insert into public.import_batch_items(batch_id, sequence, source_number, item_kind, section_id, review_state, extracted, working)
     values ($1, 1, 1, $2, $3, 'pending', '{"questionText":"Org question"}', '{"questionText":"Org question"}') returning id, updated_at::text`, [batch.id, kind, section]);
  await client.query("select set_config('eps.import_item_internal', '', true)");
  return { batch, item };
}

const blockers = async (client: SqlClient, paper = DRAFT) =>
  (await one<{ list: { reason: string }[] }>(client, "select public.exam_paper_import_blockers($1) as list", [paper])).list;

test("184: an import question blocks publishing until it is matched, and can be reopened", async (t) => {
  const result = await withFixture(async (client) => {
    const { item } = await withImport(client);
    const question = await one<{ question_id: string }>(client, "select question_id from public.exam_paper_questions where paper_id = $1", [DRAFT]);
    assert.deepEqual((await blockers(client)).map((row) => row.reason), ["pending"]);
    const decision = JSON.stringify([{ itemId: item.id, updatedAt: item.updated_at, decision: "matched", questionId: question.question_id }]);
    await actAs(client, STUDENT_ID);
    await expectError(client, "select public.admin_resolve_import_items($1, $2)", [DRAFT, decision], /DENIED|PERMISSION/);
    await actAs(client, ADMIN_ID);
    const refused = await one<{ r: { ok: boolean } }>(client, "select public.admin_publish_exam_paper($1, true) as r", [DRAFT]).catch(() => ({ r: { ok: false } }));
    assert.equal(refused.r.ok, false);
  });
  if (result === "skipped") return t.skip("requires a disposable local database");
  await withFixture(async (client) => {
    const { item } = await withImport(client);
    const question = await one<{ question_id: string }>(client, "select question_id from public.exam_paper_questions where paper_id = $1", [DRAFT]);
    await actAs(client, ADMIN_ID);
    await client.query("select public.admin_resolve_import_items($1, $2)", [DRAFT, JSON.stringify([{ itemId: item.id, updatedAt: item.updated_at, decision: "matched", questionId: question.question_id }])]);
    assert.equal((await blockers(client)).length, 0);
    await client.query("select public.admin_reopen_import_item($1, $2)", [DRAFT, item.id]);
    assert.equal((await blockers(client)).length, 1);
    await client.query("select public.admin_discard_superseded_import($1, (select batch_id from public.import_batch_items where id = $2), 'in_review', 'Old upload')", [DRAFT, item.id]);
    assert.equal((await blockers(client)).length, 0);
    assert.equal((await one<{ n: number }>(client, "select count(*)::int as n from public.import_batch_items where id = $1", [item.id])).n, 1);
  });
});

test("184: theory questions in an objective paper's import are named as the wrong part", async (t) => {
  const result = await withFixture(async (client) => {
    await withImport(client, "theory");
    assert.deepEqual((await blockers(client)).map((row) => row.reason), ["wrong_component"]);
  });
  if (result === "skipped") t.skip("requires a disposable local database");
});

test("184: replacing a paper waits for open attempts and keeps finished ones", async (t) => {
  const result = await withFixture(async (client) => {
    const attemptId = await start(client);
    await actAs(client, ADMIN_ID);
    await expectError(client, "select public.admin_replace_exam_paper($1, 'Corrected copy')", [THEORY], /PAPER_IN_PROGRESS/);
    await actAs(client, STUDENT_ID);
    await submitAnswered(client, attemptId);
    await expectError(client, "select public.admin_replace_exam_paper($1, 'Corrected copy')", [THEORY], /DENIED|PERMISSION/);
    await actAs(client, ADMIN_ID);
    await client.query("select public.admin_replace_exam_paper($1, 'Corrected copy')", [THEORY]);
    assert.equal((await one<{ status: string }>(client, "select status::text from public.exam_papers where id = $1", [THEORY])).status, "archived");
    assert.deepEqual(await one(client, "select status::text, exam_paper_id from public.exam_attempts where id = $1", [attemptId]), { status: "submitted", exam_paper_id: THEORY });
  });
  if (result === "skipped") t.skip("requires a disposable local database");
});

test("185: each optional section keeps its own limit", async (t) => {
  const result = await withFixture(async (client) => {
    for (let number = 2; number <= 5; number += 1) {
      await client.query(
        `with q as (insert into public.questions(subject_id, question_type, question_text, status)
           select subject_id, 'theory', 'Question ' || $2::int, 'published' from public.exam_papers where id = $1 returning id)
         insert into public.exam_paper_questions(paper_id, question_id, display_order, source_number) select $1, id, $2::int, $2::int from q`, [THEORY, number]);
    }
    await client.query("update public.exam_papers set expected_question_count = 5 where id = $1", [THEORY]);
    const section = (key: string, from: number, to: number, pick?: number) => ({ key, label: `Section ${key}`, from, to, kind: "theory", rule: pick ? { mode: "choose", pick } : { mode: "all" } });
    const structure = JSON.stringify({ version: 1, profile: "custom", parts: [{ key: "P", label: "Theory", sections: [section("A", 1, 2, 1), section("B", 3, 4, 1), section("C", 5, 5)] }] });
    const updated = await one<{ u: string }>(client, "select updated_at::text as u from public.exam_papers where id = $1", [THEORY]);
    await actAs(client, STUDENT_ID);
    await expectError(client, "select public.admin_save_exam_sections($1, $2, 'Choose.', $3)", [THEORY, updated.u, structure], /DENIED|PERMISSION/);
    await actAs(client, ADMIN_ID);
    await expectError(client, "select public.admin_save_exam_sections($1, '2020-01-01', 'Choose.', $2)", [THEORY, structure], /PAPER_CONFLICT/);
    await client.query("select public.admin_save_exam_sections($1, $2, 'Choose.', $3)", [THEORY, updated.u, structure]);
    const attemptId = await start(client);
    const choose = (number: number, selected: boolean): [string, unknown[]] => [
      "select public.student_learning_set_theory_selection($1, (select id from public.attempt_questions where attempt_id = $1 and display_order = $2::int - 1), $3)", [attemptId, number, selected],
    ];
    await client.query(...choose(1, true));
    await expectError(client, ...choose(2, true), /SELECTION_LIMIT/);
    await expectError(client, ...choose(5, false), /SELECTION_REQUIRED/);
    assert.equal((await one<{ r: boolean }>(client, "select public.student_theory_selection_ready($1) as r", [attemptId])).r, false);
    await client.query(...choose(3, true));
    assert.equal((await one<{ r: boolean }>(client, "select public.student_theory_selection_ready($1) as r", [attemptId])).r, true);
  });
  if (result === "skipped") t.skip("requires a disposable local database");
});
