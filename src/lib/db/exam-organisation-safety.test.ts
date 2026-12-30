/**
 * Local-only RPC regression for unreleased migration 177.
 * Skips unless EPS_LOCAL_DB_URL points at 127.0.0.1 / localhost.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { createAutoFakeProvider, processAutoJobs, type ClaimedAutoJob } from "../ai/theory-assessment/auto-worker.ts";
import { lockLocalRpcFixture } from "./local-rpc-fixture-lock.ts";

const localUrl = process.env.EPS_LOCAL_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const pgRequire = createRequire(path.join(process.cwd(), "scripts", "local-016-ticket-reads-verify", "package.json"));

const ADMIN_ID = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaa1";
const STUDENT_ID = "bbbbbbbb-2222-4222-8222-bbbbbbbbbbb2";
const OTHER_ID = "cccccccc-3333-4333-8333-ccccccccccc3";
const PART_A = "d1111111-1111-4111-8111-1111111111a1";
const PART_B = "d1111111-1111-4111-8111-1111111111b1";
const THEORY = "d1111111-1111-4111-8111-1111111111c1";
const DRAFT = "d1111111-1111-4111-8111-1111111111d1";

type SqlClient = {
  connect: () => Promise<void>;
  end: () => Promise<void>;
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
};

function isLocalDb(url: string) {
  try {
    const parsed = new URL(url);
    return parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
  } catch {
    return false;
  }
}

async function actAs(client: SqlClient, userId: string) {
  await client.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
  await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId, role: "authenticated" })]);
}

async function expectError(client: SqlClient, sql: string, params: unknown[], message: RegExp) {
  await client.query("savepoint expect_error");
  try {
    await client.query(sql, params);
    assert.fail(`expected ${message}`);
  } catch (error) {
    assert.match(`${(error as Error).message} ${(error as { detail?: string }).detail ?? ""}`, message);
    assert.notEqual((error as { code?: string }).code, "40001", "deterministic validation must not use a retryable SQLSTATE");
  } finally {
    await client.query("rollback to savepoint expect_error");
  }
}

async function withFixture(run: (client: SqlClient) => Promise<void>): Promise<"skipped" | void> {
  if (!isLocalDb(localUrl)) return "skipped";
  const pg = pgRequire("pg") as { Client: new (config: { connectionString: string }) => SqlClient };
  const client = new pg.Client({ connectionString: localUrl });
  await client.connect();
  try {
    await client.query("begin");
    await lockLocalRpcFixture(client);
    for (const [id, name, role] of [
      [ADMIN_ID, "Org admin", "admin"],
      [STUDENT_ID, "Org student", "student"],
      [OTHER_ID, "Other student", "student"],
    ] as const) {
      await client.query(
        `insert into auth.users(id,email,raw_user_meta_data) values ($1::uuid, ($1::uuid)::text || '@example.test', jsonb_build_object('full_name', $2::text))`,
        [id, name],
      );
      if (role === "admin") {
        await client.query("update public.profiles set role='admin',is_active=true where id=$1", [id]);
        await client.query("select public.admin_bootstrap_membership($1,'super_admin',null,null,'{}'::text[])", [id]);
      } else {
        await client.query("update public.profiles set role='student',is_active=true where id=$1", [id]);
        await client.query(
          `insert into public.subscriptions(student_id, plan_id, status, source, starts_at, expires_at)
           select $1::uuid, id, 'active', 'admin', now() - interval '1 day', now() + interval '30 days'
           from public.subscription_plans order by created_at limit 1`,
          [id],
        );
      }
    }
    await client.query(
      `insert into public.exam_papers(id,subject_id,year,title,paper_type,status,exam_body,examination,session,country_code,
         paper_number,duration_minutes,expected_question_count,source_classification,instructions)
       select v.id, s.id, 2016, v.title, v.kind::public.exam_paper_type, 'draft', 'WAEC', 'WASSCE', 'may_june', 'GH',
              v.num, v.duration, 1, 'official_past_paper', v.instructions
       from (select id from public.subjects where slug = 'english-language') s
       cross join (values
         ($1::uuid, 'Org Part A', 'objective', '1', 60, 'Answer all questions.'),
         ($2::uuid, 'Org Part B', 'objective', '1B', 45, 'Answer all questions.'),
         ($3::uuid, 'Org Theory', 'theory', '2', 120, 'Answer three questions.'),
         ($4::uuid, 'Org Draft unpublished', 'objective', '1C', 30, 'Draft only.')
       ) v(id, title, kind, num, duration, instructions)`,
      [PART_A, PART_B, THEORY, DRAFT],
    );
    for (const [paperId, kind] of [[PART_A, "objective"], [PART_B, "objective"], [THEORY, "theory"], [DRAFT, "objective"]] as const) {
      const question = await client.query(
        `insert into public.questions(subject_id,question_type,question_text,status)
         select subject_id, $2::public.question_type, 'Org question', 'published' from public.exam_papers where id = $1 returning id`,
        [paperId, kind],
      );
      await client.query(
        "insert into public.exam_paper_questions(paper_id,question_id,display_order,source_number) values ($1,$2,1,1)",
        [paperId, question.rows[0]?.id],
      );
      if (kind === "objective") {
        await client.query(
          `insert into public.question_options(question_id, option_label, option_text, is_correct, display_order)
           values ($1,'A','Yes',true,1), ($1,'B','No',false,2)`,
          [question.rows[0]?.id],
        );
      }
    }
    await client.query("update public.exam_papers set question_selection_rule='answer_all' where id=$1", [THEORY]);
    await run(client);
  } finally {
    await client.query("rollback");
    await client.end();
  }
}

test("atomic publication rolls back valid papers when a selected paper fails readiness", async (t) => {
  const result = await withFixture(async (client) => {
    await actAs(client, STUDENT_ID);
    await expectError(client, "select public.admin_publish_exam_papers_atomic($1::uuid[])", [[PART_A]], /ADMIN_PUBLISH_PERMISSION_DENIED/);
    await actAs(client, ADMIN_ID);
    const valid = [PART_A, PART_B].sort();
    await client.query("savepoint verify_first_publication");
    const first = await client.query("select public.admin_publish_exam_paper($1, true) as payload", [valid[0]]);
    assert.equal((first.rows[0]?.payload as { ok?: boolean } | undefined)?.ok, true);
    await client.query("rollback to savepoint verify_first_publication");
    await client.query("update public.exam_papers set duration_minutes = null where id = $1", [valid[1]]);

    const batch = await client.query("select public.admin_publish_exam_papers_atomic($1::uuid[]) as payload", [valid]);
    assert.deepEqual(batch.rows[0]?.payload, { ok: false, paperId: valid[1], reason: "not_publishable" });
    const papers = await client.query("select status from public.exam_papers where id = any($1::uuid[]) order by id", [valid]);
    assert.deepEqual(papers.rows.map((paper) => paper.status), ["draft", "draft"]);
  });
  if (result === "skipped") t.skip("requires a disposable local database");
});

test("automatic organisation reuses the verified sitting and is idempotent", async (t) => {
  const result = await withFixture(async (client) => {
    const sql = "select public.admin_organise_exam_component($1, 'english_language', array['p1_part_a','p1_part_b','p2_complete'], $2, $2, $3) as payload";
    await actAs(client, STUDENT_ID);
    await expectError(client, sql, [PART_A, "p1_part_a", 1], /ADMIN_PERMISSION_DENIED/);
    await actAs(client, ADMIN_ID);
    const first = await client.query(sql, [PART_A, "p1_part_a", 1]);
    const second = await client.query(sql, [PART_B, "p1_part_b", 2]);
    const retry = await client.query(sql, [PART_B, "p1_part_b", 2]);
    const group = (row: Record<string, unknown> | undefined) => (row?.payload as { groupId?: string } | undefined)?.groupId;
    assert.ok(group(first.rows[0]));
    assert.equal(group(second.rows[0]), group(first.rows[0]));
    assert.equal(group(retry.rows[0]), group(first.rows[0]));
    await expectError(client, sql, [DRAFT, "p1_part_b", 2], /EXAM_GROUP/);
    const members = await client.query("select paper_id from public.exam_group_members where group_id = $1 order by component_order", [group(first.rows[0])]);
    assert.deepEqual(members.rows.map((row) => row.paper_id), [PART_A, PART_B]);
  });
  if (result === "skipped") t.skip("requires a disposable local database");
});

test("an import reuses its confirmed draft destination without changing provenance", async (t) => {
  const result = await withFixture(async (client) => {
    await actAs(client, ADMIN_ID);
    await client.query("update public.exam_papers set source_classification = null where id = $1", [PART_A]);
    await client.query(
      "select public.admin_organise_exam_component($1, 'english_language', array['p1_part_a','p1_part_b','p2_complete'], 'p1_part_a', 'Ignored label', 1)",
      [PART_A],
    );
    const reused = await client.query(
      `select public.admin_save_organised_exam_paper(
        jsonb_build_object('subject_id', subject_id, 'year', year, 'session', session,
          'country_code', country_code, 'exam_body', exam_body, 'examination', examination, 'paper_type', paper_type),
        'english_language', array['p1_part_a','p1_part_b','p2_complete'], 'p1_part_a', 'Ignored label', 1, true
      ) as id from public.exam_papers where id = $1`,
      [PART_A],
    );
    assert.equal(reused.rows[0]?.id, PART_A);
    const joined = await client.query(
      "select p.source_classification, m.component_label from public.exam_papers p join public.exam_group_members m on m.paper_id = p.id where p.id = $1",
      [PART_A],
    );
    assert.deepEqual(joined.rows[0], { source_classification: null, component_label: "Paper 1 Part A" });
  });
  if (result === "skipped") t.skip("requires a disposable local database");
});

test("organised creation applies explicit provenance through the audited classification RPC", async (t) => {
  const result = await withFixture(async (client) => {
    await actAs(client, ADMIN_ID);
    const sql = `select public.admin_save_organised_exam_paper(
      jsonb_build_object('subject_id', subject_id, 'year', 2018, 'session', session,
        'country_code', country_code, 'exam_body', exam_body, 'examination', examination,
        'paper_type', paper_type, 'source_classification', $2::text),
      'english_language', array['p1_part_a','p1_part_b','p2_complete'],
      'p1_part_a', 'Ignored', 1, true
    ) as id from public.exam_papers where id = $1`;
    await expectError(client, sql, [PART_A, "unknown"], /PAPER_SOURCE_INVALID/);
    const first = await client.query(sql, [PART_A, "practice_adaptation"]);
    const repeat = await client.query(sql, [PART_A, "practice_adaptation"]);
    assert.ok(first.rows[0]?.id);
    assert.equal(repeat.rows[0]?.id, first.rows[0]?.id);
    const paper = await client.query("select source_classification from public.exam_papers where id = $1", [first.rows[0]?.id]);
    assert.equal(paper.rows[0]?.source_classification, "practice_adaptation");
  });
  if (result === "skipped") t.skip("requires a disposable local database");
});

test("blank theory submission releases a system-attributed zero without provider dispatch", async (t) => {
  const result = await withFixture(async (client) => {
    await client.query("update public.exam_paper_questions set marks = 10 where paper_id = $1", [THEORY]);
    await client.query("update public.questions set model_answer = 'Original reference' where id = (select question_id from public.exam_paper_questions where paper_id = $1)", [THEORY]);
    await client.query("update public.exam_papers set status = 'published' where id = $1", [THEORY]);
    await actAs(client, STUDENT_ID);
    const started = await client.query(
      "select public.student_start_past_paper($1, gen_random_uuid(), null, null) as payload",
      [THEORY],
    );
    const attemptId = (started.rows[0]?.payload as { attemptId?: string } | undefined)?.attemptId;
    assert.ok(attemptId);
    await client.query("update public.questions set model_answer = 'Later edit' where id = (select question_id from public.exam_paper_questions where paper_id = $1)", [THEORY]);
    const frozen = await client.query(
      "select f.reference->>'referenceAnswer' as reference from public.theory_attempt_marking_inputs f join public.attempt_questions aq on aq.id = f.attempt_question_id where aq.attempt_id = $1",
      [attemptId],
    );
    assert.equal(frozen.rows[0]?.reference, "Original reference");
    await client.query("select public.student_learning_submit($1, null)", [attemptId]);
    const mark = await client.query(
      "select status, awarded_total, maximum_total, assessed_by, released_automatically from public.theory_assessments where attempt_id = $1",
      [attemptId],
    );
    assert.deepEqual(mark.rows[0], {
      status: "marked", awarded_total: "0.00", maximum_total: "10.00", assessed_by: null, released_automatically: true,
    });
    const operations = await client.query(
      "select o.status, o.dispatched_at from public.theory_auto_operations o join public.theory_auto_jobs j on j.id = o.job_id where j.attempt_id = $1",
      [attemptId],
    );
    assert.deepEqual(operations.rows, [{ status: "successful", dispatched_at: null }]);
    const audit = await client.query("select attempt_id from public.theory_automatic_releases where attempt_id = $1", [attemptId]);
    assert.equal(audit.rows.length, 1);
    await expectError(client, "select public.admin_recover_blank_theory_assessment($1)", [attemptId], /AUTO_MARK_FORBIDDEN/);
    await actAs(client, ADMIN_ID);
    await expectError(client, "select public.admin_recover_blank_theory_assessment($1)", [attemptId], /AUTO_RECOVERY_INELIGIBLE/);
  });
  if (result === "skipped") t.skip("requires a disposable local database");
});

test("mixed theory releases only after section B closes and excludes objective marks", async (t) => {
  const result = await withFixture(async (client) => {
    await client.query(
      "update public.exam_paper_questions set marks = 10, display_order = 2, source_number = 2 where paper_id = $1", [THEORY],
    );
    await client.query(
      `update public.exam_papers set paper_type = 'mixed', section_a_duration_minutes = 60,
      section_b_duration_minutes = 60, expected_question_count = 2 where id = $1`, [THEORY],
    );
    await client.query(
      `insert into public.exam_paper_questions(paper_id,question_id,display_order,source_number,marks)
      select $1, question_id, 1, 1, 1 from public.exam_paper_questions where paper_id = $2`,
      [THEORY, PART_A],
    );
    await client.query("update public.exam_papers set status = 'published' where id = $1", [THEORY]);
    await actAs(client, STUDENT_ID);
    const started = await client.query(
      "select public.student_start_past_paper($1, gen_random_uuid(), null, null) as payload", [THEORY],
    );
    const attemptId = (started.rows[0]?.payload as { attemptId?: string } | undefined)?.attemptId;
    assert.ok(attemptId);
    await client.query("select public.student_learning_submit($1, 'A')", [attemptId]);
    await client.query("select public.student_start_section_b($1)", [attemptId]);
    await client.query("select public.student_learning_submit($1, 'B')", [attemptId]);
    const state = await client.query("select public.student_theory_auto_state($1) as payload", [attemptId]);
    const payload = state.rows[0]?.payload as { phase: string; submitted: number; completed: number };
    assert.deepEqual([payload.phase, payload.submitted, payload.completed], ["complete", 1, 1]);
    const assessment = await client.query(
      "select awarded_total, maximum_total, released_automatically from public.theory_assessments where attempt_id = $1",
      [attemptId],
    );
    assert.deepEqual(assessment.rows, [{ awarded_total: "0.00", maximum_total: "10.00", released_automatically: true }]);
  });
  if (result === "skipped") t.skip("requires a disposable local database");
});

/** Marks this attempt's queued answers through the real queue functions with the fake provider. */
async function runFakeWorker(client: SqlClient, attemptId: string) {
  return processAutoJobs({
    provider: createAutoFakeProvider(), rollout: true, workerId: "integration-v2", limit: 40,
    concurrency: 1, budgetMs: 5000, timeoutMs: 1000, maxOutputTokens: 500,
    store: {
      async claim(worker, limit) {
        const claimed = await client.query("select public.theory_auto_claim_jobs_v2($1, $2) as payload", [worker, limit]);
        type FrozenJob = Omit<ClaimedAutoJob, "snapshot"> & {
          attemptId: string;
          snapshot: ClaimedAutoJob["snapshot"] & { questionSnapshot: { questionText: string } };
        };
        return (claimed.rows[0]?.payload as FrozenJob[])
          .filter((item) => item.attemptId === attemptId)
          .map((item) => ({ ...item, snapshot: { ...item.snapshot, question: { text: item.snapshot.questionSnapshot.questionText, parts: [] } } }));
      },
      async dispatch(...args) {
        const row = await client.query("select public.theory_auto_mark_dispatched($1, $2, $3, $4, $5) as payload", args);
        return row.rows[0]?.payload as { ok: boolean };
      },
      async complete(...args) {
        const row = await client.query("select public.theory_auto_complete_job($1, $2, $3) as payload", args);
        return row.rows[0]?.payload as { ok: boolean };
      },
      async release(...args) {
        await client.query("select public.theory_auto_release_lease($1, $2, $3)", args);
      },
    },
  });
}

test("new workers complete frozen model and provisional jobs through the database", async (t) => {
  for (const [reference, expected] of [["A supplied answer", "model_answer"], [null, "provisional"], ["x".repeat(20001), "invalid_reference"]] as const) {
    const result = await withFixture(async (client) => {
      await client.query("update public.exam_paper_questions set marks = 10 where paper_id = $1", [THEORY]);
      await client.query(
        "update public.questions set model_answer = $2 where id = (select question_id from public.exam_paper_questions where paper_id = $1)",
        [THEORY, reference],
      );
      await client.query("update public.exam_papers set status = 'published' where id = $1", [THEORY]);
      await actAs(client, STUDENT_ID);
      const started = await client.query(
        "select public.student_start_past_paper($1, gen_random_uuid(), null, null) as payload", [THEORY],
      );
      const attemptId = (started.rows[0]?.payload as { attemptId?: string } | undefined)?.attemptId;
      assert.ok(attemptId);
      const question = await client.query("select id, question_snapshot->'nodes'->0->>'key' as key from public.attempt_questions where attempt_id = $1", [attemptId]);
      const validation = await client.query(
        `select public.theory_auto_responses_valid(jsonb_build_object($2::text, jsonb_build_object('text', repeat('x', 20000))), question_snapshot) as boundary,
        public.theory_auto_responses_valid(jsonb_build_object($2::text, jsonb_build_object('text', repeat('x', 20001))), question_snapshot) as oversized,
        public.theory_auto_responses_valid(jsonb_build_object($2::text, '{}'::jsonb), question_snapshot) as missing_text,
        public.theory_auto_responses_valid('{"unknown-target":{"text":"answer"}}', question_snapshot) as unrelated
        from public.attempt_questions where id = $1`,
        [question.rows[0]?.id, question.rows[0]?.key],
      );
      assert.deepEqual(validation.rows, [{ boundary: true, oversized: false, missing_text: false, unrelated: false }]);
      await client.query("select public.student_learning_save_theory_response($1, $2, $3, $4, 1)",
        [attemptId, question.rows[0]?.id, question.rows[0]?.key, "Assess this answer"]);
      await client.query("select public.student_learning_submit($1, null)", [attemptId]);
      const job = await client.query(
        "select status, review_reason, snapshot#>>'{guide,referenceSource}' as source from public.theory_auto_jobs where attempt_id = $1",
        [attemptId],
      );
      if (expected === "invalid_reference") {
        assert.deepEqual(job.rows, [{ status: "needs_review", review_reason: expected, source: null }]);
        return;
      }
      assert.deepEqual(job.rows, [{ status: "queued", review_reason: null, source: expected }]);
      const privilege = await client.query(
        "select has_function_privilege('authenticated', 'public.theory_auto_claim_jobs_v2(text,integer)', 'execute') as allowed",
      );
      assert.equal(privilege.rows[0]?.allowed, false);
      const legacy = await client.query("select public.theory_auto_claim_jobs('legacy', 40) as payload");
      assert.equal((legacy.rows[0]?.payload as Array<{ attemptId: string }>).some((item) => item.attemptId === attemptId), false);
      const run = await runFakeWorker(client, attemptId);
      assert.equal(run.providerCalls, 1);
      const assessment = await client.query(
        "select ta.status, ta.released_automatically, ea.maximum_score from public.theory_assessments ta join public.exam_attempts ea on ea.id = ta.attempt_id where ta.attempt_id = $1",
        [attemptId],
      );
      assert.deepEqual(assessment.rows, [{ status: "marked", released_automatically: true, maximum_score: "10.00" }]);
    });
    if (result === "skipped") { t.skip("requires a disposable local database"); return; }
  }
});

async function confirmGroup(client: SqlClient) {
  await actAs(client, ADMIN_ID);
  const result = await client.query(
    `select public.admin_confirm_exam_group($1, $2::text[], $3::jsonb) as payload`,
    [
      "english_language",
      ["p1_part_a", "p1_part_b", "p2_complete"],
      JSON.stringify([
        { paperId: PART_A, componentKey: "p1_part_a", componentLabel: "Objective", componentOrder: 1 },
        { paperId: PART_B, componentKey: "p1_part_b", componentLabel: "Part B literature objective", componentOrder: 2 },
        { paperId: THEORY, componentKey: "p2_complete", componentLabel: "Paper 2 theory", componentOrder: 3 },
      ]),
    ],
  );
  return String((result.rows[0]?.payload as { groupId: string }).groupId);
}

test("confirmation replacement conflicts are rejected before unchanged success", async () => {
  const result = await withFixture(async (client) => {
    await actAs(client, ADMIN_ID);
    await client.query(
      "update public.exam_papers set instructions=null, duration_minutes=null, expected_question_count=null where id=$1",
      [DRAFT],
    );
    await client.query(
      "select public.admin_confirm_import_paper_setup($1,$2,60,1,null,false)",
      [DRAFT, "Original instructions"],
    );
    await expectError(
      client,
      "select public.admin_confirm_import_paper_setup($1,$2,60,1,null,false)",
      [DRAFT, "Changed instructions"],
      /IMPORT_SETUP_REPLACE_REQUIRED/,
    );
    const saved = await client.query(
      "select public.admin_confirm_import_paper_setup($1,$2,60,1,null,false) as payload",
      [DRAFT, "Original instructions"],
    );
    const payload = saved.rows[0]?.payload as { unchanged: boolean; instructions: string; durationMinutes: number };
    assert.equal(payload.unchanged, true);
    assert.equal(payload.instructions, "Original instructions");
    assert.equal(payload.durationMinutes, 60);
  });
  if (result === "skipped") return;
});

test("invalid English component combinations cannot be confirmed or appear complete", async () => {
  const result = await withFixture(async (client) => {
    await actAs(client, ADMIN_ID);
    await expectError(
      client,
      "select public.admin_confirm_exam_group($1,$2::text[],$3::jsonb)",
      [
        "english_language",
        ["p1_complete", "p1_part_b", "p2_complete"],
        JSON.stringify([
          { paperId: PART_A, componentKey: "p1_complete", componentLabel: "Paper 1", componentOrder: 1 },
          { paperId: PART_B, componentKey: "p1_part_b", componentLabel: "Part B", componentOrder: 2 },
          { paperId: THEORY, componentKey: "p2_complete", componentLabel: "Paper 2", componentOrder: 3 },
        ]),
      ],
      /EXAM_GROUP_INVALID/,
    );
    await expectError(
      client,
      "select public.admin_confirm_exam_group($1,$2::text[],$3::jsonb)",
      [
        "english_language",
        ["p1_part_a", "p1_part_b", "p2_complete"],
        JSON.stringify([
          { paperId: THEORY, componentKey: "p1_part_a", componentLabel: "Looks complete", componentOrder: 1 },
          { paperId: PART_B, componentKey: "p1_part_b", componentLabel: "Part B", componentOrder: 2 },
          { paperId: PART_A, componentKey: "p2_complete", componentLabel: "Paper 2", componentOrder: 3 },
        ]),
      ],
      /EXAM_GROUP_COMPONENT_TYPE/,
    );
  });
  if (result === "skipped") return;
});

test("student catalogue omits unpublished component metadata", async () => {
  const result = await withFixture(async (client) => {
    await client.query("update public.exam_papers set status='published' where id = any($1)", [[PART_A, PART_B, THEORY]]);
    const groupId = await confirmGroup(client);
    await actAs(client, ADMIN_ID);
    await expectError(
      client,
      "select public.admin_add_exam_group_member($1,$2,'practical','Hidden draft',4)",
      [groupId, DRAFT],
      /EXAM_GROUP_INVALID/,
    );
    await client.query("update public.exam_papers set status='draft' where id=$1", [PART_B]);
    await actAs(client, STUDENT_ID);
    const catalogue = await client.query("select public.student_exams_catalogue() as payload");
    const groups = ((catalogue.rows[0]?.payload as { examGroups: Array<{ id: string; members: Array<{ paperId: string; status?: string }> }> }).examGroups) ?? [];
    const group = groups.find((item) => item.id === groupId);
    assert.ok(group);
    assert.equal(group!.members.some((member) => member.paperId === DRAFT), false);
    assert.equal(group!.members.every((member) => member.status == null), true);
    assert.equal(group!.members.length, 2);
  });
  if (result === "skipped") return;
});

test("sitting start is idempotent and does not attach a standalone attempt", async () => {
  const result = await withFixture(async (client) => {
    await client.query("update public.exam_papers set status='published' where id = any($1)", [[PART_A, PART_B, THEORY]]);
    const groupId = await confirmGroup(client);
    await actAs(client, STUDENT_ID);
    const standaloneId = "eeeeeeee-4444-4444-8444-eeeeeeeeeee4";
    await client.query(
      "select public.student_start_past_paper($1,$2,null,null)",
      [PART_A, standaloneId],
    );
    const requestId = "ffffffff-5555-4555-8555-fffffffffff5";
    const first = await client.query(
      "select public.student_start_exam_sitting($1,'full',null,$2) as payload",
      [groupId, requestId],
    );
    const second = await client.query(
      "select public.student_start_exam_sitting($1,'full',null,$2) as payload",
      [groupId, requestId],
    );
    const third = await client.query(
      "select public.student_start_exam_sitting($1,'full',null,$2) as payload",
      [groupId, "99999999-6666-4666-8666-999999999995"],
    );
    const sittingA = (first.rows[0]?.payload as { examSittingId: string; attemptId: string });
    const sittingB = (second.rows[0]?.payload as { examSittingId: string; attemptId: string });
    const sittingC = (third.rows[0]?.payload as { examSittingId: string; attemptId: string });
    assert.equal(sittingA.examSittingId, sittingB.examSittingId);
    assert.equal(sittingA.attemptId, sittingB.attemptId);
    assert.equal(sittingA.examSittingId, sittingC.examSittingId);
    assert.notEqual(sittingA.attemptId, undefined);
    const linked = await client.query(
      "select attempt_id from public.exam_sitting_steps where sitting_id=$1 and component_order=1",
      [sittingA.examSittingId],
    );
    assert.notEqual(linked.rows[0]?.attempt_id, (await client.query(
      "select id from public.exam_attempts where client_request_id=$1",
      [standaloneId],
    )).rows[0]?.id);
    const sittings = await client.query(
      "select count(*)::int as n from public.exam_sittings where student_id=$1 and group_id=$2",
      [STUDENT_ID, groupId],
    );
    assert.equal(sittings.rows[0]?.n, 1);
    const attempts = await client.query(
      "select count(*)::int as n from public.exam_sitting_steps where attempt_id is not null and sitting_id=$1",
      [sittingA.examSittingId],
    );
    assert.equal(attempts.rows[0]?.n, 1);
  });
  if (result === "skipped") return;
});

test("incomplete full sittings leave ranking undecided and do not reset genuine ineligibility", async () => {
  const result = await withFixture(async (client) => {
    await client.query("update public.exam_papers set status='published' where id = any($1)", [[PART_A, PART_B, THEORY]]);
    const groupId = await confirmGroup(client);
    await actAs(client, STUDENT_ID);
    const started = await client.query(
      "select public.student_start_exam_sitting($1,'full',null,$2) as payload",
      [groupId, "12121212-7777-4777-8777-121212121212"],
    );
    const attemptId = (started.rows[0]?.payload as { attemptId: string }).attemptId;
    const sitting = await client.query("select ranking_opt_in from public.exam_attempts where id=$1", [attemptId]);
    assert.equal(sitting.rows[0]?.ranking_opt_in, false, "missing consent is a genuine ranking decision");
    await client.query("update public.ranking_settings set launch_at = now() - interval '1 day' where singleton");
    await client.query(
      `insert into public.student_ranking_participation(student_id, participate, nickname)
       values ($1, true, 'Org Rank')
       on conflict (student_id) do update set participate = true, nickname = 'Org Rank', withdrawn_at = null`,
      [STUDENT_ID],
    );
    const consented = await client.query(
      "select public.student_start_exam_sitting($1,'component','p1_part_b',$2) as payload",
      [groupId, "56565656-9999-4999-8999-565656565656"],
    );
    const componentAttempt = (consented.rows[0]?.payload as { attemptId: string }).attemptId;
    const componentRank = await client.query("select ranking_opt_in from public.exam_attempts where id=$1", [componentAttempt]);
    assert.equal(componentRank.rows[0]?.ranking_opt_in, false, "component practice stays outside official rankings");
    await client.query("update public.exam_attempts set ranking_opt_in = false where id=$1", [attemptId]);
    await client.query("select public.ranking_freeze_attempt($1)", [attemptId]);
    const kept = await client.query("select ranking_opt_in from public.exam_attempts where id=$1", [attemptId]);
    assert.equal(kept.rows[0]?.ranking_opt_in, false);
  });
  if (result === "skipped") return;
});

test("a consented unfinished full sitting stays ranking-undecided", async () => {
  const result = await withFixture(async (client) => {
    await client.query("update public.exam_papers set status='published' where id = any($1)", [[PART_A, PART_B, THEORY]]);
    const groupId = await confirmGroup(client);
    await client.query("update public.ranking_settings set launch_at = now() - interval '1 day' where singleton");
    await client.query(
      `insert into public.student_ranking_participation(student_id, participate, nickname)
       values ($1, true, 'Org Rank')`,
      [STUDENT_ID],
    );
    await actAs(client, STUDENT_ID);
    const started = await client.query(
      "select public.student_start_exam_sitting($1,'full',null,$2) as payload",
      [groupId, "78787878-1010-4101-8101-787878787878"],
    );
    const attemptId = (started.rows[0]?.payload as { attemptId: string }).attemptId;
    const sitting = await client.query(
      "select ranking_opt_in, ranking_nickname from public.exam_attempts where id=$1",
      [attemptId],
    );
    assert.equal(sitting.rows[0]?.ranking_opt_in, null);
    assert.equal(sitting.rows[0]?.ranking_nickname, "Org Rank");
    const snapshot = await client.query(
      `select ranking_participate, ranking_nickname from public.exam_sittings
       where student_id=$1 and group_id=$2 and mode='full'`,
      [STUDENT_ID, groupId],
    );
    assert.equal(snapshot.rows[0]?.ranking_participate, true);
    assert.equal(snapshot.rows[0]?.ranking_nickname, "Org Rank");
  });
  if (result === "skipped") return;
});

test("official full sitting freezes ranking consent, nickname and withdrawal at start", async () => {
  const result = await withFixture(async (client) => {
    await client.query("update public.exam_papers set status='published' where id = any($1)", [[PART_A, PART_B, THEORY]]);
    const groupId = await confirmGroup(client);
    await client.query("update public.ranking_settings set launch_at = now() - interval '1 day' where singleton");
    await client.query(
      `insert into public.student_ranking_participation(student_id, participate, nickname)
       values ($1, true, 'Start Nick')`,
      [STUDENT_ID],
    );
    await actAs(client, STUDENT_ID);
    const started = await client.query(
      "select public.student_start_exam_sitting($1,'full',null,$2) as payload",
      [groupId, "78787878-2020-4202-8202-787878787878"],
    );
    const sittingId = (started.rows[0]?.payload as { examSittingId: string; attemptId: string }).examSittingId;
    const attemptA = (started.rows[0]?.payload as { attemptId: string }).attemptId;
    const afterStart = await client.query(
      "select ranking_opt_in, ranking_nickname from public.exam_attempts where id=$1",
      [attemptA],
    );
    assert.equal(afterStart.rows[0]?.ranking_opt_in, null);
    assert.equal(afterStart.rows[0]?.ranking_nickname, "Start Nick");

    await client.query(
      "update public.student_ranking_participation set nickname='Changed Nick' where student_id=$1",
      [STUDENT_ID],
    );
    await client.query("select public.student_learning_submit($1, null)", [attemptA]);
    const afterA = await client.query(
      "select ranking_opt_in, ranking_nickname from public.exam_attempts where id=$1",
      [attemptA],
    );
    assert.equal(afterA.rows[0]?.ranking_opt_in, null);
    assert.equal(afterA.rows[0]?.ranking_nickname, "Start Nick");

    const continuedB = await client.query(
      "select public.student_continue_exam_sitting($1,$2) as payload",
      [attemptA, "78787878-2020-4202-8202-787878787879"],
    );
    const attemptB = (continuedB.rows[0]?.payload as { attemptId: string }).attemptId;
    const afterB = await client.query(
      "select ranking_opt_in, ranking_nickname from public.exam_attempts where id=$1",
      [attemptB],
    );
    assert.equal(afterB.rows[0]?.ranking_opt_in, null);
    assert.equal(afterB.rows[0]?.ranking_nickname, "Start Nick");

    await client.query(
      `update public.student_ranking_participation
       set participate=false, withdrawn_at=now(), last_withdrawal_at=now()
       where student_id=$1`,
      [STUDENT_ID],
    );
    await client.query("select public.student_learning_submit($1, null)", [attemptB]);
    const continuedC = await client.query(
      "select public.student_continue_exam_sitting($1,$2) as payload",
      [attemptB, "78787878-2020-4202-8202-787878787880"],
    );
    const attemptC = (continuedC.rows[0]?.payload as { attemptId: string }).attemptId;
    await client.query("select public.student_learning_submit($1, null)", [attemptC]);

    const completed = await client.query(
      `select st.component_key, ea.ranking_opt_in, ea.ranking_nickname, s.status
       from public.exam_sitting_steps st
       join public.exam_attempts ea on ea.id=st.attempt_id
       join public.exam_sittings s on s.id=st.sitting_id
       where st.sitting_id=$1
       order by st.component_order`,
      [sittingId],
    );
    assert.equal(completed.rows[0]?.status, "completed");
    assert.equal(completed.rows[0]?.ranking_opt_in, true);
    assert.equal(completed.rows[0]?.ranking_nickname, "Start Nick");
    assert.equal(completed.rows[1]?.ranking_opt_in, true);
    assert.equal(completed.rows[1]?.ranking_nickname, "Start Nick");
    assert.equal(completed.rows[2]?.ranking_opt_in, false);

    const entries = await client.query(
      `select nickname_frozen, hidden_by_withdrawal
       from public.ranking_entries where student_id=$1`,
      [STUDENT_ID],
    );
    assert.ok(entries.rows.length >= 1, "start-time consent still records official objective components");
    assert.equal(entries.rows.every((row) => row.nickname_frozen === "Start Nick"), true);
    assert.equal(entries.rows.every((row) => row.hidden_by_withdrawal === true), true);

    await client.query(
      `update public.student_ranking_participation
       set participate=false, nickname='Start Nick', withdrawn_at=null
       where student_id=$1`,
      [STUDENT_ID],
    );
    const inverse = await client.query(
      "select public.student_start_exam_sitting($1,'full',null,$2) as payload",
      [groupId, "78787878-3030-4303-8303-787878787878"],
    );
    const inverseSitting = (inverse.rows[0]?.payload as { examSittingId: string; attemptId: string }).examSittingId;
    const inverseA = (inverse.rows[0]?.payload as { attemptId: string }).attemptId;
    const inverseStart = await client.query(
      "select ranking_opt_in from public.exam_attempts where id=$1",
      [inverseA],
    );
    assert.equal(inverseStart.rows[0]?.ranking_opt_in, false);
    await client.query(
      `update public.student_ranking_participation
       set participate=true, nickname='Late Nick', withdrawn_at=null
       where student_id=$1`,
      [STUDENT_ID],
    );
    await client.query("select public.student_learning_submit($1, null)", [inverseA]);
    const inverseB = ((await client.query(
      "select public.student_continue_exam_sitting($1,$2) as payload",
      [inverseA, "78787878-3030-4303-8303-787878787879"],
    )).rows[0]?.payload as { attemptId: string }).attemptId;
    await client.query("select public.student_learning_submit($1, null)", [inverseB]);
    const inverseC = ((await client.query(
      "select public.student_continue_exam_sitting($1,$2) as payload",
      [inverseB, "78787878-3030-4303-8303-787878787880"],
    )).rows[0]?.payload as { attemptId: string }).attemptId;
    await client.query("select public.student_learning_submit($1, null)", [inverseC]);
    const inverseDone = await client.query(
      `select ea.ranking_opt_in, ea.ranking_nickname
       from public.exam_sitting_steps st
       join public.exam_attempts ea on ea.id=st.attempt_id
       where st.sitting_id=$1
       order by st.component_order`,
      [inverseSitting],
    );
    assert.equal(inverseDone.rows.every((row) => row.ranking_opt_in === false), true);
    assert.equal(inverseDone.rows.every((row) => row.ranking_nickname == null), true);
  });
  if (result === "skipped") return;
});

test("standalone official ranking freeze still uses start-time participation", async () => {
  const result = await withFixture(async (client) => {
    await client.query("update public.exam_papers set status='published' where id=$1", [PART_A]);
    await client.query("update public.ranking_settings set launch_at = now() - interval '1 day' where singleton");
    await client.query(
      `insert into public.student_ranking_participation(student_id, participate, nickname)
       values ($1, true, 'Solo Nick')`,
      [STUDENT_ID],
    );
    await actAs(client, STUDENT_ID);
    const started = await client.query(
      "select public.student_start_past_paper($1,$2,null,null) as payload",
      [PART_A, "78787878-4040-4404-8404-787878787878"],
    );
    const attemptId = String((started.rows[0]?.payload as { attemptId: string }).attemptId);
    const frozen = await client.query(
      "select ranking_opt_in, ranking_nickname from public.exam_attempts where id=$1",
      [attemptId],
    );
    assert.equal(frozen.rows[0]?.ranking_opt_in, true);
    assert.equal(frozen.rows[0]?.ranking_nickname, "Solo Nick");
    await client.query(
      "update public.student_ranking_participation set nickname='Later Nick' where student_id=$1",
      [STUDENT_ID],
    );
    await client.query("select public.ranking_freeze_attempt($1)", [attemptId]);
    const kept = await client.query(
      "select ranking_opt_in, ranking_nickname from public.exam_attempts where id=$1",
      [attemptId],
    );
    assert.equal(kept.rows[0]?.ranking_opt_in, true);
    assert.equal(kept.rows[0]?.ranking_nickname, "Solo Nick");
  });
  if (result === "skipped") return;
});

test("grouped papers cannot change identity and unused members can be detached", async () => {
  const result = await withFixture(async (client) => {
    const groupId = await confirmGroup(client);
    await expectError(
      client,
      "update public.exam_papers set year = 2015 where id=$1",
      [PART_A],
      /EXAM_GROUP_IDENTITY_CONFLICT/,
    );
    await actAs(client, ADMIN_ID);
    await client.query("select public.admin_detach_exam_group_member($1,$2)", [groupId, THEORY]);
    const members = await client.query("select count(*)::int as n from public.exam_group_members where group_id=$1", [groupId]);
    assert.equal(members.rows[0]?.n, 2);
    await actAs(client, STUDENT_ID);
    await expectError(
      client,
      "select public.admin_detach_exam_group_member($1,$2)",
      [groupId, PART_A],
      /ADMIN_PERMISSION_DENIED/,
    );
  });
  if (result === "skipped") return;
});

test("students cannot start or detach another student's sitting", async () => {
  const result = await withFixture(async (client) => {
    await client.query("update public.exam_papers set status='published' where id = any($1)", [[PART_A, PART_B, THEORY]]);
    const groupId = await confirmGroup(client);
    await actAs(client, OTHER_ID);
    await expectError(
      client,
      "select public.admin_confirm_exam_group($1,$2::text[],$3::jsonb)",
      ["english_language", ["p1_part_a", "p1_part_b", "p2_complete"], "[]"],
      /ADMIN_PERMISSION_DENIED/,
    );
    await actAs(client, STUDENT_ID);
    const started = await client.query(
      "select public.student_start_exam_sitting($1,'full',null,$2) as payload",
      [groupId, "34343434-8888-4888-8888-343434343434"],
    );
    const attemptId = (started.rows[0]?.payload as { attemptId: string }).attemptId;
    await actAs(client, OTHER_ID);
    const status = await client.query("select public.student_exam_sitting_status($1) as payload", [attemptId]);
    assert.equal((status.rows[0]?.payload as { sitting: boolean }).sitting, false);
  });
  if (result === "skipped") return;
});

test("180: alternatives are validated before capture and the trend is owner scoped", async t => {
  const result = await withFixture(async (client) => {
    await actAs(client, STUDENT_ID);
    await expectError(client, "select public.admin_confirm_objective_options($1,null)", [PART_A], /PERMISSION_DENIED/);
    const rules = [{label:"Prose", options:[[1,1],[2,2]]}];
    const confirm = "select public.admin_confirm_objective_options($1,$2::jsonb)";
    await actAs(client, ADMIN_ID);
    await expectError(client, confirm, [PART_A,JSON.stringify(rules)], /INVALID_OPTIONS/);
    await client.query("insert into public.exam_paper_questions(paper_id,question_id,display_order,source_number) select $1,question_id,2,2 from public.exam_paper_questions where paper_id=$2", [PART_A,PART_B]);
    await client.query("update public.exam_papers set expected_question_count=2 where id=$1", [PART_A]);
    await client.query(confirm,[PART_A,JSON.stringify(rules)]);
    await client.query("select public.admin_publish_exam_paper($1,true)",[PART_A]);
    await actAs(client, STUDENT_ID);
    await expectError(client, "select public.student_start_past_paper($1,gen_random_uuid(),null,null)", [PART_A], /SELECTION_REQUIRED/);
    await expectError(client, "select public.student_start_selected(gen_random_uuid(),$2,$1)", [PART_A,JSON.stringify({[PART_A]:[2]})], /INVALID_SELECTION/);
    const result = await client.query("select public.student_start_selected(gen_random_uuid(),$2,$1) as payload", [PART_A,JSON.stringify({[PART_A]:[1]})]);
    const id = (result.rows[0]?.payload as {attemptId:string}).attemptId;
    const rows = await client.query("select question_snapshot->>'sourceNumber' as source_number from public.attempt_questions where attempt_id=$1",[id]);
    assert.deepEqual(rows.rows.map(row=>Number(row.source_number)),[2]);
    await client.query("select public.student_learning_submit($1,null)",[id]);
    const scores = await client.query("select * from public.student_performance_trend() where kind='objective'");
    assert.equal(scores.rows[0]?.assessments,1);
    assert.equal(Number(scores.rows[0]?.total_percent),0);
    await actAs(client, OTHER_ID);
    assert.equal((await client.query("select * from public.student_performance_trend()")).rows.length,0);
  });
  if (result === "skipped") t.skip("requires a disposable local database");
});

test("181: a teacher's draft marks stay private and editable until finalised", async (t) => {
  const result = await withFixture(async (client) => {
    await client.query("update public.exam_paper_questions set marks = 10 where paper_id = $1", [THEORY]);
    await client.query("update public.exam_papers set status = 'published' where id = $1", [THEORY]);
    await actAs(client, STUDENT_ID);
    const started = await client.query("select public.student_start_past_paper($1, gen_random_uuid(), null, null) as payload", [THEORY]);
    const attemptId = (started.rows[0]?.payload as { attemptId: string }).attemptId;
    const question = (await client.query("select id, question_snapshot->'nodes'->0->>'key' as key from public.attempt_questions where attempt_id = $1", [attemptId])).rows[0];
    await client.query("select public.student_learning_save_theory_response($1, $2, $3, 'A typed answer', 1)", [attemptId, question?.id, question?.key]);
    await client.query("select public.student_learning_submit($1, null)", [attemptId]);

    await actAs(client, ADMIN_ID);
    const save = async (mark: number, comment: string, revision: number) => (await client.query(
      "select public.admin_save_theory_assessment_question($1, $2, jsonb_build_object($3::text, $4::numeric), $5, $6) as payload",
      [attemptId, question?.id, question?.key, mark, comment, revision],
    )).rows[0]?.payload as { revision: number };
    const state = async () => (await client.query("select status::text, awarded_total from public.theory_assessments where attempt_id = $1", [attemptId])).rows[0];

    const first = await save(3, "", 0);
    assert.equal((await state())?.status, "in_progress");
    const second = await save(7, "Add one more example.", first.revision);
    assert.equal((await state())?.status, "in_progress");
    const releases = await client.query("select 1 from public.theory_automatic_releases where attempt_id = $1", [attemptId]);
    assert.equal(releases.rows.length, 0);

    await client.query("select public.admin_finalise_theory_assessment($1, $2)", [attemptId, second.revision]);
    const final = await state();
    assert.equal(final?.status, "marked");
    assert.equal(Number(final?.awarded_total), 7);
    const comment = await client.query("select comment from public.theory_assessment_questions where attempt_id = $1", [attemptId]);
    assert.equal(comment.rows[0]?.comment, "Add one more example.");
  });
  if (result === "skipped") t.skip("requires a disposable local database");
});

test("181: automatic marking never publishes over a teacher's draft marks or comments", async (t) => {
  for (const draft of ["mark", "comment", "none"] as const) {
    const result = await withFixture(async (client) => {
      await client.query(
        `with q as (insert into public.questions(subject_id,question_type,question_text,status)
           select subject_id, 'theory', 'Second theory question', 'published' from public.exam_papers where id = $1 returning id)
         insert into public.exam_paper_questions(paper_id,question_id,display_order,source_number) select $1, id, 2, 2 from q`,
        [THEORY],
      );
      await client.query("update public.exam_paper_questions set marks = 10 where paper_id = $1", [THEORY]);
      await client.query("update public.exam_papers set status = 'published', expected_question_count = 2 where id = $1", [THEORY]);
      await actAs(client, STUDENT_ID);
      const started = await client.query("select public.student_start_past_paper($1, gen_random_uuid(), null, null) as payload", [THEORY]);
      const attemptId = (started.rows[0]?.payload as { attemptId: string }).attemptId;
      const questions = (await client.query(
        "select id, question_snapshot->'nodes'->0->>'key' as key from public.attempt_questions where attempt_id = $1 order by display_order", [attemptId],
      )).rows as Array<{ id: string; key: string }>;
      for (const question of questions) {
        await client.query("select public.student_learning_save_theory_response($1, $2, $3, 'A typed answer', 1)", [attemptId, question.id, question.key]);
      }
      await client.query("select public.student_learning_submit($1, null)", [attemptId]);

      await actAs(client, ADMIN_ID);
      const revision = async () => Number((await client.query("select revision from public.theory_assessments where attempt_id = $1", [attemptId])).rows[0]?.revision ?? 0);
      const save = async (question: { id: string }, marks: Record<string, number>, comment: string) => client.query(
        "select public.admin_save_theory_assessment_question($1, $2, $3::jsonb, $4, $5)",
        [attemptId, question.id, JSON.stringify(marks), comment, await revision()],
      );
      if (draft === "mark") await save(questions[0]!, { [questions[0]!.key]: 6 }, "Teacher comment");
      if (draft === "comment") await save(questions[0]!, {}, "Teacher comment");

      const run = await runFakeWorker(client, attemptId);
      assert.equal(run.providerCalls, draft === "mark" ? 1 : 2);
      const status = async () => (await client.query("select status::text from public.theory_assessments where attempt_id = $1", [attemptId])).rows[0]?.status;
      const progress = async () => (await client.query("select public.admin_theory_mark_paper_progress($1) as payload", [attemptId])).rows[0]?.payload as { phase: string; awaitingFinalise: boolean };
      if (draft === "none") {
        assert.equal(await status(), "marked");
        assert.equal((await progress()).awaitingFinalise, false);
        return;
      }

      // Every answer is marked, but nothing reaches the student and the teacher's work is intact.
      assert.equal(await status(), "in_progress");
      const pending = await progress();
      assert.deepEqual([pending.phase, pending.awaitingFinalise], ["finishing", true]);
      const release = await client.query("select public.theory_auto_try_release_attempt($1, $2) as released", [attemptId, ADMIN_ID]);
      assert.equal(release.rows[0]?.released, false);
      assert.equal((await client.query("select 1 from public.theory_automatic_releases where attempt_id = $1", [attemptId])).rows.length, 0);
      const comment = async () => (await client.query("select comment from public.theory_assessment_questions where attempt_question_id = $1", [questions[0]!.id])).rows[0]?.comment;
      assert.equal(await comment(), "Teacher comment");
      await actAs(client, STUDENT_ID);
      const seen = (await client.query("select public.student_theory_auto_state($1) as payload", [attemptId])).rows[0]?.payload as { phase: string; questions: Array<{ state: string; awarded: number | null; feedback: string | null }> };
      assert.equal(seen.phase, "review");
      assert.deepEqual(seen.questions.map(({ state, awarded, feedback }) => ({ state, awarded, feedback })), [
        { state: "review", awarded: null, feedback: null }, { state: "review", awarded: null, feedback: null },
      ]);

      await actAs(client, ADMIN_ID);
      await client.query("select public.admin_finalise_theory_assessment($1, $2)", [attemptId, await revision()]);
      assert.equal(await status(), "marked");
      assert.equal(await comment(), "Teacher comment");
      if (draft === "mark") {
        const mark = await client.query("select marks_awarded from public.theory_assessment_marks where attempt_question_id = $1", [questions[0]!.id]);
        assert.equal(Number(mark.rows[0]?.marks_awarded), 6);
      }
    });
    if (result === "skipped") { t.skip("requires a disposable local database"); return; }
  }
});

/** Extends a one-question fixture paper to the given number of published questions. */
async function addQuestions(client: SqlClient, paperId: string, total: number, kind: "objective" | "theory") {
  for (let position = 2; position <= total; position += 1) {
    const question = await client.query(
      `insert into public.questions(subject_id,question_type,question_text,status)
       select subject_id, $2::public.question_type, 'Question ' || $3::text, 'published' from public.exam_papers where id = $1 returning id`,
      [paperId, kind, position],
    );
    await client.query("insert into public.exam_paper_questions(paper_id,question_id,display_order,source_number) values ($1,$2,$3,$3)", [paperId, question.rows[0]?.id, position]);
    if (kind === "objective") {
      await client.query(
        "insert into public.question_options(question_id, option_label, option_text, is_correct, display_order) values ($1,'A','Yes',true,1), ($1,'B','No',false,2)",
        [question.rows[0]?.id],
      );
    }
  }
  await client.query("update public.exam_papers set expected_question_count = $2 where id = $1", [paperId, total]);
}

test("180: chosen objective sets keep their count, answers and score through resume and retry", async (t) => {
  const result = await withFixture(async (client) => {
    // Position 1 is compulsory. Prose offers 2-3 or 4-5; Drama offers 6, 7 or 8.
    await addQuestions(client, PART_A, 8, "objective");
    await actAs(client, ADMIN_ID);
    const rules = [{ label: "Prose", options: [[2, 3], [4, 5]] }, { label: "Drama", options: [[6, 6], [7, 7], [8, 8]] }];
    await client.query("select public.admin_confirm_objective_options($1,$2::jsonb)", [PART_A, JSON.stringify(rules)]);
    await client.query("select public.admin_publish_exam_paper($1,true)", [PART_A]);

    await actAs(client, STUDENT_ID);
    const start = "select public.student_start_selected($3::uuid,$2::jsonb,$1::uuid) as payload";
    const request = "56565656-1111-4111-8111-565656565656";
    for (const choice of [[1], [1, 3], [1, -1], [1, "2"], [1, 2, 0]]) {
      await expectError(client, start, [PART_A, JSON.stringify({ [PART_A]: choice }), request], /SELECTION_REQUIRED|INVALID_SELECTION/);
    }
    const choices = JSON.stringify({ [PART_A]: [1, 2] });
    const attemptId = ((await client.query(start, [PART_A, choices, request])).rows[0]?.payload as { attemptId: string }).attemptId;
    const questions = async () => (await client.query(
      "select id, (question_snapshot->>'sourceNumber')::int as number from public.attempt_questions where attempt_id=$1 order by display_order", [attemptId],
    )).rows as Array<{ id: string; number: number }>;
    assert.deepEqual((await questions()).map((row) => row.number), [1, 4, 5, 8]);

    // A repeated request, even with other choices, returns the same attempt unchanged.
    const again = (await client.query(start, [PART_A, JSON.stringify({ [PART_A]: [0, 0] }), request])).rows[0]?.payload as { attemptId: string };
    assert.equal(again.attemptId, attemptId);
    assert.equal((await client.query("select 1 from public.exam_attempts where student_id=$1", [STUDENT_ID])).rows.length, 1);
    assert.deepEqual((await questions()).map((row) => row.number), [1, 4, 5, 8]);

    // Three of the four are answered, two of them correctly.
    for (const [index, label] of [[0, "A"], [1, "A"], [2, "B"]] as const) {
      const question = (await questions())[index]!;
      const option = await client.query(
        "select o->>'id' as id from public.attempt_questions, jsonb_array_elements(question_snapshot->'options') o where attempt_questions.id=$1 and o->>'label'=$2", [question.id, label],
      );
      assert.ok(option.rows[0]?.id);
      await client.query("select public.student_learning_save_answer($1,$2,$3,1)", [attemptId, question.id, option.rows[0]?.id]);
    }
    const resumed = (await client.query("select public.student_learning_payload($1) as payload", [attemptId])).rows[0]?.payload as { questions: Array<{ selection: unknown }> };
    assert.equal(resumed.questions.length, 4);
    assert.equal(resumed.questions.filter((row) => row.selection !== null).length, 3);

    await client.query("select public.student_learning_submit($1,null)", [attemptId]);
    await client.query("select public.student_learning_submit($1,null)", [attemptId]);
    const score = (await client.query("select objective_score::float as awarded, maximum_score::float as maximum from public.exam_attempts where id=$1", [attemptId])).rows[0];
    assert.deepEqual({ ...score }, { awarded: 2, maximum: 4 });
  });
  if (result === "skipped") t.skip("requires a disposable local database");
});

test("theory choice rules enforce compulsory questions, limits and replacements", async (t) => {
  for (const rule of ["answer_any", "required_plus_any"] as const) {
    const result = await withFixture(async (client) => {
      await addQuestions(client, THEORY, 4, "theory");
      await client.query("update public.exam_paper_questions set marks = 10 where paper_id = $1", [THEORY]);
      const bank = (await client.query("select question_id from public.exam_paper_questions where paper_id=$1 order by display_order", [THEORY])).rows.map((row) => String(row.question_id));
      const config = rule === "answer_any" ? { count: 2 } : { requiredQuestionIds: [bank[3]], additionalCount: 1 };
      await client.query("update public.exam_papers set question_selection_rule=$2, question_selection_config=$3::jsonb, status='published' where id=$1", [THEORY, rule, JSON.stringify(config)]);
      await actAs(client, STUDENT_ID);
      const attemptId = ((await client.query("select public.student_start_past_paper($1,gen_random_uuid(),null,null) as payload", [THEORY])).rows[0]?.payload as { attemptId: string }).attemptId;
      const rows = (await client.query("select id, question_snapshot->'nodes'->0->>'key' as key from public.attempt_questions where attempt_id=$1 order by display_order", [attemptId])).rows as Array<{ id: string; key: string }>;
      const choose = "select public.student_learning_set_theory_selection($1,$2,$3) as payload";
      const selected = async () => (await client.query("select display_order from public.attempt_questions where attempt_id=$1 and selected_for_submission order by display_order", [attemptId])).rows.map((row) => Number(row.display_order));
      const submit = "select public.student_learning_submit($1,null)";

      assert.deepEqual(await selected(), rule === "answer_any" ? [] : [3]);
      await expectError(client, submit, [attemptId], /THEORY_SELECTION_INCOMPLETE/);
      await client.query("select public.student_learning_save_theory_response($1,$2,$3,'Kept answer',1)", [attemptId, rows[0]!.id, rows[0]!.key]);
      await client.query(choose, [attemptId, rows[0]!.id, true]);
      if (rule === "answer_any") await client.query(choose, [attemptId, rows[3]!.id, true]);
      else await expectError(client, choose, [attemptId, rows[3]!.id, false], /THEORY_SELECTION_REQUIRED/);
      await expectError(client, choose, [attemptId, rows[1]!.id, true], /THEORY_SELECTION_LIMIT/);

      // Replacing an optional choice keeps the first answer but submits only the replacement.
      await client.query(choose, [attemptId, rows[0]!.id, false]);
      await expectError(client, submit, [attemptId], /THEORY_SELECTION_INCOMPLETE/);
      await client.query(choose, [attemptId, rows[1]!.id, true]);
      await client.query(choose, [attemptId, rows[1]!.id, true]);
      assert.deepEqual(await selected(), [1, 3]);
      const kept = await client.query("select theory_responses->$2->>'text' as text from public.attempt_answers where attempt_question_id=$1", [rows[0]!.id, rows[0]!.key]);
      assert.equal(kept.rows[0]?.text, "Kept answer");

      await client.query(submit, [attemptId]);
      const closed = (await client.query(choose, [attemptId, rows[0]!.id, true])).rows[0]?.payload as { closed?: boolean };
      assert.equal(closed.closed, true);
      assert.deepEqual(await selected(), [1, 3]);
      const assessment = (await client.query("select status::text, awarded_total::float as awarded, maximum_total::float as maximum from public.theory_assessments where attempt_id=$1", [attemptId])).rows[0];
      assert.deepEqual({ ...assessment }, { status: "marked", awarded: 0, maximum: 20 });
    });
    if (result === "skipped") { t.skip("requires a disposable local database"); return; }
  }
});

const startPaper = "select public.student_start_selected(gen_random_uuid(),'{}',$1) as payload";

async function publishAll(client: SqlClient) {
  await client.query("update public.exam_paper_questions set marks = 10 where paper_id = $1", [THEORY]);
  await client.query("update public.exam_papers set status='published' where id = any($1)", [[PART_A, PART_B, THEORY]]);
}

test("182: rapid starts are refused without affecting exams already open", async (t) => {
  const result = await withFixture(async (client) => {
    await publishAll(client);
    const groupId = await confirmGroup(client);
    await actAs(client, STUDENT_ID);
    const attemptOf = (payload: unknown) => (payload as { attemptId: string }).attemptId;

    // A sitting and nine more starts are ordinary activity.
    const sitting = attemptOf((await client.query("select public.student_start_exam_sitting($1,'full',null,gen_random_uuid()) as payload", [groupId])).rows[0]?.payload);
    const request = "56565656-8888-4888-8888-565656565656";
    const first = "select public.student_start_selected($2,'{}',$1) as payload";
    const theory = attemptOf((await client.query(first, [THEORY, request])).rows[0]?.payload);
    for (let count = 2; count < 10; count += 1) await client.query(startPaper, [PART_A]);

    // Every route to a new attempt is refused, including calling the older function directly.
    await expectError(client, startPaper, [PART_A], /EXAM_START_LIMIT/);
    await expectError(client, "select public.student_start_past_paper($1,gen_random_uuid(),null,null)", [PART_A], /EXAM_START_LIMIT/);
    const subject = (await client.query("select subject_id from public.exam_papers where id=$1", [PART_A])).rows[0]?.subject_id;
    await expectError(client, "select public.student_start_objective_practice($1,null,1,gen_random_uuid())", [subject], /EXAM_START_LIMIT/);
    await expectError(client, "select public.student_start_mock($1,1,'mixed','end',true,null,gen_random_uuid(),'objective','untimed')", [subject], /EXAM_START_LIMIT/);

    // Retrying an earlier start still opens it, and reopening the sitting still works.
    assert.equal(attemptOf((await client.query(first, [THEORY, request])).rows[0]?.payload), theory);
    assert.equal(attemptOf((await client.query("select public.student_start_exam_sitting($1,'full',null,gen_random_uuid()) as payload", [groupId])).rows[0]?.payload), sitting);

    // Autosaving, submitting and moving to the sitting's next component continue as normal.
    const deadline = async () => String((await client.query("select expires_at from public.exam_attempts where id=$1", [theory])).rows[0]?.expires_at);
    const before = await deadline();
    const question = (await client.query("select id, question_snapshot->'nodes'->0->>'key' as key from public.attempt_questions where attempt_id=$1", [theory])).rows[0];
    for (let revision = 1; revision <= 60; revision += 1) {
      await client.query("select public.student_learning_save_theory_response($1,$2,$3,$4,$5)", [theory, question?.id, question?.key, `Draft ${revision}`, revision]);
    }
    assert.equal(await deadline(), before);
    await client.query("select public.student_learning_submit($1,null)", [theory]);
    await client.query("select public.student_learning_submit($1,null)", [sitting]);
    const next = attemptOf((await client.query("select public.student_start_selected(gen_random_uuid(),'{}',null,null,null,null,null,null,$1) as payload", [sitting])).rows[0]?.payload);
    assert.notEqual(next, sitting);
    await expectError(client, startPaper, [PART_A], /EXAM_START_LIMIT/);
  });
  if (result === "skipped") t.skip("requires a disposable local database");
});

test("182: the start limit is per student, covers longer periods and clears by itself", async (t) => {
  const result = await withFixture(async (client) => {
    await publishAll(client);
    const age = (minutes: number) => client.query("update public.exam_attempts set created_at = clock_timestamp() - make_interval(mins => $2) where student_id=$1", [STUDENT_ID, minutes]);
    const copy = (count: number) => client.query(
      `insert into public.exam_attempts(student_id, subject_id, mode, learning_mode, status, client_request_id, created_at)
       select $1, subject_id, 'practice', 'learn', 'abandoned', gen_random_uuid(), clock_timestamp() from public.exam_papers, generate_series(1,$2::int) where id=$3`,
      [STUDENT_ID, count, PART_A],
    );
    await actAs(client, STUDENT_ID);
    for (let count = 0; count < 10; count += 1) await client.query(startPaper, [PART_A]);
    await expectError(client, startPaper, [PART_A], /EXAM_START_LIMIT/);

    await actAs(client, OTHER_ID);
    await client.query(startPaper, [PART_A]);

    await actAs(client, STUDENT_ID);
    await age(6);
    await client.query(startPaper, [PART_A]);

    // Maintenance is not limited, and its rows still count towards the student's own total.
    await actAs(client, ADMIN_ID);
    await copy(29);
    await age(30);
    await actAs(client, STUDENT_ID);
    await expectError(client, startPaper, [PART_A], /EXAM_START_LIMIT/);
    await age(61);
    await client.query(startPaper, [PART_A]);
    await actAs(client, ADMIN_ID);
    await copy(109);
    await age(23 * 60);
    await actAs(client, STUDENT_ID);
    await expectError(client, startPaper, [PART_A], /EXAM_START_LIMIT/);
    await age(24 * 60 + 1);
    await client.query(startPaper, [PART_A]);
  });
  if (result === "skipped") t.skip("requires a disposable local database");
});

test("182: only submissions that change nothing are limited", async (t) => {
  const result = await withFixture(async (client) => {
    await publishAll(client);
    await actAs(client, STUDENT_ID);
    const begin = async (paper: string) => ((await client.query(startPaper, [paper])).rows[0]?.payload as { attemptId: string }).attemptId;
    const submit = "select public.student_learning_submit($1,null)";
    const status = async (id: string) => (await client.query("select status::text from public.exam_attempts where id=$1", [id])).rows[0]?.status;
    const [done, open, expiring] = [await begin(PART_A), await begin(THEORY), await begin(PART_B)];
    const subject = (await client.query("select subject_id from public.exam_papers where id=$1", [PART_A])).rows[0]?.subject_id;
    const practice = ((await client.query("select public.student_start_objective_practice($1,null,1,gen_random_uuid()) as payload", [subject])).rows[0]?.payload as { attemptId: string }).attemptId;

    // Double clicks and retries after a lost reply still get the result back.
    for (let count = 0; count < 21; count += 1) await client.query(submit, [done]);
    await expectError(client, submit, [done], /EXAM_SUBMIT_LIMIT/);

    // Work that is still open can always be submitted, by the student or by the clock.
    await client.query(submit, [open]);
    assert.equal(await status(open), "submitted");
    await client.query("update public.exam_attempts set started_at = started_at - interval '3 hours', expires_at = clock_timestamp() - interval '1 second' where id=$1", [expiring]);
    await client.query(submit, [expiring]);
    assert.equal(await status(expiring), "auto_submitted");
    await client.query("select public.student_submit_objective_practice($1)", [practice]);
    assert.equal(await status(practice), "submitted");
    await expectError(client, "select public.student_submit_objective_practice($1)", [practice], /EXAM_SUBMIT_LIMIT/);
    const jobs = await client.query("select count(*)::int as n from public.theory_auto_jobs where attempt_id=$1", [open]);
    assert.equal(jobs.rows[0]?.n, 1);

    await client.query("update public.student_submission_limits set window_started_at = clock_timestamp() - interval '6 minutes' where student_id=$1", [STUDENT_ID]);
    await client.query(submit, [done]);
  });
  if (result === "skipped") t.skip("requires a disposable local database");
});

test("182: students cannot read, reset or bypass the limits", async (t) => {
  const result = await withFixture(async (client) => {
    await actAs(client, STUDENT_ID);
    await client.query("set local role authenticated");
    await expectError(client, "select * from public.student_submission_limits", [], /permission denied/);
    await expectError(client, "delete from public.student_submission_limits", [], /permission denied/);
    await expectError(client, "select public.student_limit_repeat_submission()", [], /permission denied/);
    await expectError(client, "delete from public.exam_attempts", [], /permission denied/);
    await expectError(client, "update public.exam_attempts set created_at = now() - interval '2 days'", [], /permission denied/);
    await client.query("reset role");
  });
  if (result === "skipped") t.skip("requires a disposable local database");
});
