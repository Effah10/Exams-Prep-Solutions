/**
 * Local-only RPC regression for unreleased migration 177.
 * Skips unless EPS_LOCAL_DB_URL points at 127.0.0.1 / localhost.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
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
       from (select id from public.subjects where slug = 'english-language' or name ilike '%english%' order by id limit 1) s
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
    const sitting = await client.query("select ranking_opt_in from public.exam_attempts where id=$1", [attemptId]);
    assert.equal(sitting.rows[0]?.ranking_opt_in, null);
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
