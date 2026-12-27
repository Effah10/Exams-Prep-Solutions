/**
 * Local-only RPC regression for migration 174 (shared passages, frozen layouts, stem repair).
 * Runs inside one transaction that is always rolled back.
 * Skips unless EPS_LOCAL_DB_URL points at 127.0.0.1 / localhost (never hosted).
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

import { englishPaper2Structure, mathsPaper2Structure } from "./exam-structure.ts";
import { lockLocalRpcFixture } from "../db/local-rpc-fixture-lock.ts";

const localUrl = process.env.EPS_LOCAL_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const pgRequire = createRequire(path.join(process.cwd(), "scripts", "local-016-ticket-reads-verify", "package.json"));

const ADMIN_ID = "5a1f4a2e-7b4c-4b8e-9a51-0c6f1d2e3a41";
const STUDENT_ID = "6b2e5b3f-8c5d-4c9f-8b62-1d7e2e3f4b52";
const OTHER_STUDENT_ID = "7c3f6c40-9d6e-4da0-9c73-2e8f3f405c63";
const PAPER_ID = "8d407d51-ae7f-4eb1-8d84-3f90405161d4";
const OTHER_PAPER_ID = "9e518e62-bf80-4fc2-9e95-40a1516272e5";
const Q6_ID = "af629f73-c091-4ad3-8fa6-51b2627383f6";
const Q7_ID = "b073a084-d1a2-4be4-90b7-62c373849407";
const REPAIR_ID = "c184b195-e2b3-4cf5-a1c8-73d48495a518";
const ATTEMPT_ID = "d295c2a6-f3c4-4d06-b2d9-84e595a6b629";

const PASSAGE =
  "The harmattan arrived early that year. Dust settled on every roof in the town, and the market traders covered their goods before dawn.";

type SqlClient = {
  connect: () => Promise<void>;
  end: () => Promise<void>;
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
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
    assert.match((error as Error).message, message);
    const code = (error as { code?: string }).code;
    assert.notEqual(code, "40001", "deterministic validation must not use a retryable SQLSTATE");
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
    for (const [id, name] of [[ADMIN_ID, "Structure admin"], [STUDENT_ID, "Structure student"], [OTHER_STUDENT_ID, "Other student"]]) {
      await client.query(
        `insert into auth.users(id,email,raw_user_meta_data) values ($1::uuid, ($1::uuid)::text || '@example.test', jsonb_build_object('full_name', $2::text))`,
        [id, name],
      );
    }
    await client.query("update public.profiles set role='admin',is_active=true where id=$1", [ADMIN_ID]);
    await client.query("select public.admin_bootstrap_membership($1,'super_admin',null,null,'{}'::text[])", [ADMIN_ID]);
    await client.query(
      `insert into public.exam_papers(id,subject_id,year,title,paper_type,status,exam_body,examination,session,country_code,structure)
       select v.id, s.id, 2023, v.title, 'theory', 'draft', 'WAEC', 'WASSCE', 'may_june', 'GH', v.structure
       from (select id from public.subjects order by id limit 1) s
       cross join (values
         ($1::uuid, 'Disposable structure paper', '{"profile":"english_language_paper2"}'::jsonb),
         ($2::uuid, 'Disposable second paper', null::jsonb)
       ) v(id, title, structure)`,
      [PAPER_ID, OTHER_PAPER_ID],
    );
    await client.query(
      `insert into public.questions(id,subject_id,question_type,question_text)
       select v.id, p.subject_id, 'theory', v.body from public.exam_papers p
       cross join (values
         ($2::uuid, 'Read the passage and answer the questions on it.' || E'\n\n' || $5::text || E'\n\n' || 'Why did the traders cover their goods?'),
         ($3::uuid, $5::text || E'\n\n' || 'What arrived early that year?'),
         ($4::uuid, 'Study the map of the coast.' || E'\n\n' || '(a) Explain two causes of coastal erosion in the area.')
       ) v(id, body)
       where p.id = $1`,
      [PAPER_ID, Q6_ID, Q7_ID, REPAIR_ID, PASSAGE],
    );
    await client.query(
      `insert into public.exam_paper_questions(paper_id,question_id,display_order,source_number)
       values ($1,$2,1,6), ($1,$3,2,7), ($1,$4,3,8)`,
      [PAPER_ID, Q6_ID, Q7_ID, REPAIR_ID],
    );
    await client.query("select public.theory_import_open_write()");
    await client.query(
      `insert into public.theory_question_parts(question_id,stable_key,source_label,prompt,display_order)
       values ($1,'a','a','Explain two causes of coastal erosion in the area.',1)`,
      [REPAIR_ID],
    );
    await run(client);
  } finally {
    await client.query("rollback");
    await client.end();
  }
}

async function linkPassage(client: SqlClient) {
  const items = [];
  for (const id of [Q6_ID, Q7_ID]) {
    const row = await client.query(
      "select question_text, public.exam_passage_strip(question_text, $2) as next from public.questions where id = $1",
      [id, PASSAGE],
    );
    items.push({ questionId: id, expectedText: row.rows[0]?.question_text, newText: row.rows[0]?.next });
  }
  return client.query("select public.admin_link_exam_paper_passage($1,'passage','Harmattan',$2,$3::jsonb) as result", [
    PAPER_ID,
    PASSAGE,
    JSON.stringify(items),
  ]);
}

test("a shared passage is stored once, frozen into attempts and shown only to the attempt owner", async () => {
  const result = await withFixture(async (client) => {
    await actAs(client, STUDENT_ID);
    await expectError(client, "select public.admin_link_exam_paper_passage($1,'passage',null,$2,'[]'::jsonb)", [PAPER_ID, PASSAGE], /ADMIN_PERMISSION_DENIED/);

    await actAs(client, ADMIN_ID);
    await expectError(
      client,
      "select public.admin_link_exam_paper_passage($1,'passage',null,$2,$3::jsonb)",
      [PAPER_ID, PASSAGE, JSON.stringify([{ questionId: Q6_ID, expectedText: "stale text", newText: "x" }])],
      /PASSAGE_QUESTION_CHANGED/,
    );
    const linked = await linkPassage(client);
    const { passageId, linked: count } = linked.rows[0]?.result as { passageId: string; linked: number };
    assert.equal(count, 2);
    const stored = await client.query("select count(*)::int as n from public.exam_paper_passages where paper_id = $1", [PAPER_ID]);
    assert.equal(stored.rows[0]?.n, 1);
    // Bank text is never rewritten, so practice and mocks still show the passage with the question.
    const texts = await client.query("select question_text, version from public.questions where id = any($1::uuid[]) order by id", [[Q6_ID, Q7_ID]]);
    for (const row of texts.rows) {
      assert.ok(String(row.question_text).includes(PASSAGE));
      assert.equal(row.version, 1);
    }

    // Linking again is idempotent: the passage is not duplicated.
    const again = await linkPassage(client);
    assert.equal((again.rows[0]?.result as { linked: number }).linked, 0);

    await client.query("insert into public.exam_paper_questions(paper_id,question_id,display_order) values ($1,$2,1)", [OTHER_PAPER_ID, REPAIR_ID]);
    await expectError(
      client,
      "update public.exam_paper_questions set passage_id = $1 where paper_id = $2",
      [passageId, OTHER_PAPER_ID],
      /PASSAGE_PAPER_MISMATCH/,
    );

    await client.query(
      `insert into public.exam_attempts(id,student_id,subject_id,mode,status,exam_paper_id,paper_snapshot)
       select $1, $2, subject_id, 'practice', 'in_progress', id, jsonb_build_object('paperId', id) from public.exam_papers where id = $3`,
      [ATTEMPT_ID, STUDENT_ID, PAPER_ID],
    );
    await client.query(
      `insert into public.attempt_questions(attempt_id,question_id,display_order,question_snapshot)
       select $1, q.id, epq.display_order, jsonb_build_object('questionType','theory','questionText',q.question_text)
       from public.exam_paper_questions epq join public.questions q on q.id = epq.question_id
       where epq.paper_id = $2`,
      [ATTEMPT_ID, PAPER_ID],
    );

    // Later staff edits to the paper never change what the attempt showed.
    await client.query("update public.exam_paper_passages set body = body || ' Edited later.' where id = $1", [passageId]);
    await client.query("update public.exam_papers set structure = '{\"profile\":\"edited\"}'::jsonb where id = $1", [PAPER_ID]);

    await actAs(client, OTHER_STUDENT_ID);
    await expectError(client, "select public.student_attempt_layout($1)", [ATTEMPT_ID], /PRACTICE_NOT_FOUND/);

    await actAs(client, STUDENT_ID);
    const layout = await client.query("select public.student_attempt_layout($1) as layout", [ATTEMPT_ID]);
    const value = layout.rows[0]?.layout as {
      structure: { profile: string };
      passages: { id: string; body: string }[];
      questions: { passageId: string | null; followOn: boolean }[];
    };
    assert.equal(value.structure.profile, "english_language_paper2");
    assert.equal(value.passages.length, 1);
    assert.equal(value.passages[0]?.body, PASSAGE);
    assert.deepEqual(value.questions.map((question) => question.passageId), [passageId, passageId, null]);
    assert.doesNotMatch(JSON.stringify(value), /answer|marking|solution|correct/i);
  });
  if (result === "skipped") return;
});

test("stem repair removes only paragraphs that repeat the question's parts and is audited", async () => {
  const result = await withFixture(async (client) => {
    const original = "Study the map of the coast.\n\n(a) Explain two causes of coastal erosion in the area.";
    await actAs(client, STUDENT_ID);
    await expectError(client, "select public.admin_apply_theory_stem_repair($1,$2,$3)", [REPAIR_ID, original, "Study the map of the coast."], /ADMIN_PERMISSION_DENIED/);

    await actAs(client, ADMIN_ID);
    await expectError(client, "select public.admin_apply_theory_stem_repair($1,$2,$3)", [REPAIR_ID, "stale", "Study the map of the coast."], /THEORY_REPAIR_QUESTION_CHANGED/);
    await expectError(
      client,
      "select public.admin_apply_theory_stem_repair($1,$2,$3)",
      [REPAIR_ID, original, "(a) Explain two causes of coastal erosion in the area."],
      /THEORY_REPAIR_NOT_DETERMINISTIC/,
    );
    const repaired = await client.query("select public.admin_apply_theory_stem_repair($1,$2,$3) as result", [
      REPAIR_ID,
      original,
      "Study the map of the coast.",
    ]);
    assert.equal((repaired.rows[0]?.result as { version: number }).version, 2);
    const row = await client.query("select question_text, version from public.questions where id = $1", [REPAIR_ID]);
    assert.equal(row.rows[0]?.question_text, "Study the map of the coast.");
    const parts = await client.query("select count(*)::int as n from public.theory_question_parts where question_id = $1", [REPAIR_ID]);
    assert.equal(parts.rows[0]?.n, 1);
    const audit = await client.query(
      "select metadata->>'before' as before from public.admin_audit_logs where action = 'theory_stem_repaired' and entity_id = $1",
      [REPAIR_ID],
    );
    assert.equal(audit.rows[0]?.before, original);
  });
  if (result === "skipped") return;
});

test("a new paper can record its version beside an unversioned paper of the same sitting", async () => {
  const result = await withFixture(async (client) => {
    await actAs(client, ADMIN_ID);
    const identity = await client.query("select subject_id::text from public.exam_papers where id = $1", [PAPER_ID]);
    const payload = (extra: Record<string, unknown>) =>
      JSON.stringify({
        id: null,
        subject_id: identity.rows[0]?.subject_id,
        exam_body: "WAEC",
        examination: "WASSCE",
        year: "2023",
        paper_number: "9",
        paper_type: "theory",
        session: "may_june",
        country_code: "GH",
        duration_minutes: "120",
        ...extra,
      });
    await client.query("select public.admin_save_exam_paper($1::jsonb)", [payload({})]);
    await expectError(client, "select public.admin_save_exam_paper($1::jsonb)", [payload({})], /PAPER_DUPLICATE|PAPER_IDENTITY_DUPLICATE/);
    await expectError(client, "select public.admin_save_exam_paper($1::jsonb)", [payload({ candidate_category: "evening" })], /PAPER_CANDIDATE_CATEGORY_INVALID/);
    const versioned = await client.query("select public.admin_save_exam_paper($1::jsonb) as id", [
      payload({ candidate_category: "private", exam_version: "Practice adaptation" }),
    ]);
    const row = await client.query("select candidate_category, exam_version from public.exam_papers where id = $1", [versioned.rows[0]?.id]);
    assert.deepEqual(row.rows[0], { candidate_category: "private", exam_version: "Practice adaptation" });
  });
  if (result === "skipped") return;
});

test("paper profile rejects invalid candidate categories and versions", async () => {
  const result = await withFixture(async (client) => {
    await actAs(client, ADMIN_ID);
    await expectError(client, "select public.admin_set_exam_paper_profile($1,null,'evening',null)", [PAPER_ID], /PAPER_CANDIDATE_CATEGORY_INVALID/);
    await expectError(client, "select public.admin_set_exam_paper_profile($1,null,null,'<script>')", [PAPER_ID], /PAPER_EXAM_VERSION_INVALID/);
    await client.query("select public.admin_set_exam_paper_profile($1,null,'private','Version B')", [PAPER_ID]);
    const row = await client.query("select candidate_category, exam_version from public.exam_papers where id = $1", [PAPER_ID]);
    assert.deepEqual(row.rows[0], { candidate_category: "private", exam_version: "Version B" });
  });
  if (result === "skipped") return;
});

test("Mathematics Section B and English essay choices become server-enforced selection rules", async () => {
  const result = await withFixture(async (client) => {
    await actAs(client, ADMIN_ID);
    const ids = Array.from({ length: 7 }, (_, index) => `e0f1a2b3-c4d5-4e6f-8a9b-${String(index + 1).padStart(12, "0")}`);
    await client.query(
      `insert into public.questions(id,subject_id,question_type,question_text)
       select t.qid, p.subject_id, 'theory', 'Structured question ' || t.n
       from public.exam_papers p, unnest($2::uuid[]) with ordinality t(qid, n) where p.id = $1`,
      [OTHER_PAPER_ID, ids],
    );
    const attach = async (count: number) => {
      await client.query("delete from public.exam_paper_questions where paper_id = $1", [OTHER_PAPER_ID]);
      await client.query(
        `insert into public.exam_paper_questions(paper_id,question_id,display_order,source_number)
         select $1, id, n, n from unnest($2::uuid[]) with ordinality t(id, n)`,
        [OTHER_PAPER_ID, ids.slice(0, count)],
      );
    };
    const apply = () => client.query("select public.admin_apply_exam_structure_selection($1) as result", [OTHER_PAPER_ID]);

    await attach(5);
    await client.query("update public.exam_papers set structure = $2::jsonb where id = $1", [
      OTHER_PAPER_ID,
      JSON.stringify(mathsPaper2Structure({ sectionA: 2, sectionB: 3, sectionBPick: 2 })),
    ]);
    const maths = (await apply()).rows[0]?.result as { rule: string; config: { requiredQuestionIds: string[]; additionalCount: number } };
    assert.equal(maths.rule, "required_plus_any");
    assert.deepEqual(maths.config.requiredQuestionIds, ids.slice(0, 2));
    assert.equal(maths.config.additionalCount, 2);

    await client.query("update public.exam_papers set structure = $2::jsonb where id = $1", [
      OTHER_PAPER_ID,
      JSON.stringify(mathsPaper2Structure({ sectionA: 2, sectionB: 3, sectionBPick: 4 })),
    ]);
    await expectError(client, "select public.admin_apply_exam_structure_selection($1)", [OTHER_PAPER_ID], /STRUCTURE_SELECTION_INCOMPLETE/);

    await attach(7);
    await client.query("update public.exam_papers set structure = $2::jsonb where id = $1", [OTHER_PAPER_ID, JSON.stringify(englishPaper2Structure())]);
    const english = (await apply()).rows[0]?.result as { rule: string; config: { requiredQuestionIds: string[]; additionalCount: number } };
    assert.equal(english.rule, "required_plus_any");
    assert.deepEqual(english.config.requiredQuestionIds, ids.slice(5, 7));
    assert.equal(english.config.additionalCount, 1);
    const marks = await client.query("select count(*)::int as n from public.exam_paper_questions where paper_id = $1 and marks is not null", [OTHER_PAPER_ID]);
    assert.equal(marks.rows[0]?.n, 7);

    await actAs(client, STUDENT_ID);
    await expectError(client, "select public.admin_apply_exam_structure_selection($1)", [OTHER_PAPER_ID], /ADMIN_PERMISSION_DENIED/);
  });
  if (result === "skipped") return;
});
