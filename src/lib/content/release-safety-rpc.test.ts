/**
 * Local-only RPC regression for migration 175 (release safety corrections).
 * Each test runs inside one transaction that is always rolled back.
 * Skips unless EPS_LOCAL_DB_URL points at 127.0.0.1 / localhost (never hosted).
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

import { englishPaper1Structure } from "./exam-structure.ts";
import { lockLocalRpcFixture } from "../db/local-rpc-fixture-lock.ts";

const localUrl = process.env.EPS_LOCAL_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const pgRequire = createRequire(path.join(process.cwd(), "scripts", "local-016-ticket-reads-verify", "package.json"));

const ADMIN_ID = "1e4c2b7a-5d3f-4a61-9b0e-7c2d4f6a8b10";
const STUDENT_ID = "2f5d3c8b-6e40-4b72-8c1f-8d3e5a7b9c21";
const COMPONENT_PAPER_ID = "3a6e4d9c-7f51-4c83-9d20-9e4f6b8cad32";
const OBJECTIVE_ID = "4b7f5ead-8062-4d94-8e31-af5a7c9dbe43";
const THEORY_ID = "5c8a6fbe-9173-4ea5-9f42-b06b8daecf54";
const OTHER_THEORY_ID = "6d9b7acf-a284-4fb6-8a53-c17c9ebfd065";
const ATTEMPT_ID = "7eac8bd0-b395-40c7-9b64-d28daf0c0e76";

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

function componentStructure() {
  return { ...englishPaper1Structure(), publication: { scope: "component", components: ["p1_part_b"] } };
}

async function withFixture(run: (client: SqlClient) => Promise<void>): Promise<"skipped" | void> {
  if (!isLocalDb(localUrl)) return "skipped";
  const pg = pgRequire("pg") as { Client: new (config: { connectionString: string }) => SqlClient };
  const client = new pg.Client({ connectionString: localUrl });
  await client.connect();
  try {
    await client.query("begin");
    // Publication takes SHARE NOWAIT on import tables. Serialise local fixtures so a
    // parallel writer cannot turn this regression into PAPER_CHANGED_DURING_PUBLISH.
    await lockLocalRpcFixture(client);
    for (const [id, name] of [[ADMIN_ID, "Release admin"], [STUDENT_ID, "Release student"]]) {
      await client.query(
        `insert into auth.users(id,email,raw_user_meta_data) values ($1::uuid, ($1::uuid)::text || '@example.test', jsonb_build_object('full_name', $2::text))`,
        [id, name],
      );
    }
    await client.query("update public.profiles set role='admin',is_active=true where id=$1", [ADMIN_ID]);
    await client.query("select public.admin_bootstrap_membership($1,'super_admin',null,null,'{}'::text[])", [ADMIN_ID]);
    await client.query(
      `insert into public.exam_papers(id,subject_id,year,title,paper_type,status,exam_body,examination,session,country_code,
         paper_number,expected_question_count,structure)
       select v.id, s.id, 2023, v.title, v.kind::public.exam_paper_type, 'draft', 'WAEC', 'WASSCE', 'may_june', v.country, v.num, v.expected, v.structure
       from (select id from public.subjects order by id limit 1) s
       cross join (values
         ($1::uuid, 'Release component paper', 'objective', 'GH', 'R1', 2, $5::jsonb),
         ($2::uuid, 'Release objective', 'objective', 'GH', 'R2', 1, null::jsonb),
         ($3::uuid, 'Release theory', 'theory', 'GH', 'R3', 1, null::jsonb),
         ($4::uuid, 'Release theory elsewhere', 'theory', 'NG', 'R4', 1, null::jsonb)
       ) v(id, title, kind, country, num, expected, structure)`,
      [COMPONENT_PAPER_ID, OBJECTIVE_ID, THEORY_ID, OTHER_THEORY_ID, JSON.stringify(componentStructure())],
    );
    // Two Part B questions on the component paper, one question on each of the others.
    const members: Array<[string, string, number]> = [
      [COMPONENT_PAPER_ID, "objective", 51],
      [COMPONENT_PAPER_ID, "objective", 52],
      [OBJECTIVE_ID, "objective", 1],
      [THEORY_ID, "theory", 1],
      [OTHER_THEORY_ID, "theory", 1],
    ];
    for (const [index, [paperId, kind, sourceNumber]] of members.entries()) {
      const question = await client.query(
        `insert into public.questions(subject_id,question_type,question_text)
         select subject_id, $2::public.question_type, 'Release question ' || $3::text from public.exam_papers where id = $1 returning id`,
        [paperId, kind, String(index + 1)],
      );
      await client.query(
        "insert into public.exam_paper_questions(paper_id,question_id,display_order,source_number) values ($1,$2,$3,$4)",
        [paperId, question.rows[0]?.id, index + 1, sourceNumber],
      );
    }
    await run(client);
  } finally {
    await client.query("rollback");
    await client.end();
  }
}

test("a component publication cannot be widened through the profile or a metadata edit", async () => {
  const result = await withFixture(async (client) => {
    await client.query("update public.exam_papers set status='published' where id=$1", [COMPONENT_PAPER_ID]);

    await actAs(client, ADMIN_ID);
    await expectError(client, "select public.admin_set_exam_paper_profile($1, null)", [COMPONENT_PAPER_ID], /PUBLICATION_SCOPE_LOCKED/);
    await expectError(client, "select public.admin_set_exam_paper_profile($1, 'null'::jsonb)", [COMPONENT_PAPER_ID], /PUBLICATION_SCOPE_LOCKED/);

    // A new profile without a publication block keeps the existing component restriction.
    await client.query("select public.admin_set_exam_paper_profile($1, $2::jsonb)", [COMPONENT_PAPER_ID, JSON.stringify(englishPaper1Structure())]);
    const kept = await client.query("select structure -> 'publication' as publication from public.exam_papers where id=$1", [COMPONENT_PAPER_ID]);
    assert.deepEqual(kept.rows[0]?.publication, { scope: "component", components: ["p1_part_b"] });

    await expectError(client, "update public.exam_papers set expected_question_count = 3 where id=$1", [COMPONENT_PAPER_ID], /PUBLICATION_COMPONENT_MISMATCH/);

    // A Part A question added later cannot be carried into the component publication.
    const extra = await client.query(
      "insert into public.questions(subject_id,question_type,question_text) select subject_id,'objective','Part A extra' from public.exam_papers where id=$1 returning id",
      [COMPONENT_PAPER_ID],
    );
    await client.query("insert into public.exam_paper_questions(paper_id,question_id,display_order,source_number) values ($1,$2,9,5)", [
      COMPONENT_PAPER_ID,
      extra.rows[0]?.id,
    ]);
    await expectError(
      client,
      "select public.admin_set_exam_paper_profile($1, $2::jsonb)",
      [COMPONENT_PAPER_ID, JSON.stringify(englishPaper1Structure())],
      /PUBLICATION_COMPONENT_MISMATCH/,
    );
  });
  if (result === "skipped") return;
});

test("staff pairs must agree on recorded identity and provenance; existing rows are kept", async () => {
  const result = await withFixture(async (client) => {
    await client.query("update public.exam_papers set status='published' where id = any($1)", [[OBJECTIVE_ID, THEORY_ID, OTHER_THEORY_ID]]);
    const compatible = async (objective: string, theory: string) =>
      (await client.query(
        "select public.exam_full_exam_pair_compatible(o, t) as ok from public.exam_papers o, public.exam_papers t where o.id=$1 and t.id=$2",
        [objective, theory],
      )).rows[0]?.ok;

    assert.equal(await compatible(OBJECTIVE_ID, THEORY_ID), true);
    assert.equal(await compatible(OBJECTIVE_ID, OTHER_THEORY_ID), false);
    assert.equal(await compatible(COMPONENT_PAPER_ID, THEORY_ID), false);

    await client.query("insert into public.exam_paper_full_exam_pairs(objective_paper_id,theory_paper_id) values ($1,$2)", [OBJECTIVE_ID, THEORY_ID]);
    await expectError(
      client,
      "insert into public.exam_paper_full_exam_pairs(objective_paper_id,theory_paper_id) values ($1,$2)",
      [OBJECTIVE_ID, OTHER_THEORY_ID],
      /FULL_EXAM_PAIR_INCOMPATIBLE/,
    );

    // A later metadata change withholds the pairing without deleting it.
    for (const change of ["year = 2019", "exam_body = 'NECO'", "country_code = 'NG'", "source_classification = 'practice_adaptation'"]) {
      await client.query("savepoint change");
      await client.query(`update public.exam_papers set ${change} where id=$1`, [THEORY_ID]);
      assert.equal(await compatible(OBJECTIVE_ID, THEORY_ID), false, change);
      const valid = await client.query("select public.student_full_exam_pair_valid($1,$2) as ok", [OBJECTIVE_ID, THEORY_ID]);
      assert.equal(valid.rows[0]?.ok, false, change);
      const kept = await client.query("select count(*)::int as n from public.exam_paper_full_exam_pairs where objective_paper_id=$1", [OBJECTIVE_ID]);
      assert.equal(kept.rows[0]?.n, 1);
      await client.query("rollback to savepoint change");
    }

    // A paper listed in any staff pair is never auto-paired with another paper.
    await client.query("update public.exam_papers set country_code='GH' where id=$1", [OTHER_THEORY_ID]);
    const auto = await client.query("select public.student_full_exam_pair_valid($1,$2) as ok", [OBJECTIVE_ID, OTHER_THEORY_ID]);
    assert.equal(auto.rows[0]?.ok, false);
  });
  if (result === "skipped") return;
});

test("structure validation reports documented issues for fractions, huge values and wrong types", async () => {
  const result = await withFixture(async (client) => {
    const issues = async (patch: (structure: ReturnType<typeof componentStructure>) => unknown) => {
      const structure = JSON.parse(JSON.stringify(englishPaper1Structure()));
      const value = patch(structure) ?? structure;
      return (await client.query("select public.exam_structure_issues($1::jsonb) as issues", [JSON.stringify(value)])).rows[0]?.issues as string[];
    };
    assert.deepEqual(await issues(() => undefined), []);
    assert.ok((await issues((s) => { s.parts[0]!.sections[0]!.from = 1.5; })).includes("structure_range_invalid"));
    assert.ok((await issues((s) => { s.parts[0]!.sections[0]!.to = 1e300; })).includes("structure_range_invalid"));
    assert.ok((await issues((s) => { (s.parts[0]!.sections[0] as Record<string, unknown>).rule = { mode: "choose", pick: 1e300 }; })).includes("structure_rule_invalid"));
    assert.ok((await issues((s) => { (s.parts[0]!.sections[0] as Record<string, unknown>).rule = "all"; })).includes("structure_rule_invalid"));
    assert.ok((await issues((s) => { (s as Record<string, unknown>).totalQuestions = 79.5; })).includes("structure_total_invalid"));
    assert.ok((await issues((s) => { (s.parts[0] as Record<string, unknown>).component = 5; })).includes("structure_component_invalid"));
  });
  if (result === "skipped") return;
});

test("follow-on membership in a layout comes from the attempt, not the live paper", async () => {
  const result = await withFixture(async (client) => {
    await client.query(
      `insert into public.exam_attempts(id,student_id,subject_id,mode,status,exam_paper_id,follow_on_paper_id,paper_snapshot)
       select $1, $2, subject_id, 'practice', 'in_progress', id, $4, jsonb_build_object('paperId', id) from public.exam_papers where id = $3`,
      [ATTEMPT_ID, STUDENT_ID, OBJECTIVE_ID, THEORY_ID],
    );
    await client.query(
      `insert into public.attempt_questions(attempt_id,question_id,display_order,question_snapshot)
       select $1, q.id, epq.display_order, jsonb_build_object('questionType', q.question_type::text, 'questionText', q.question_text)
       from public.exam_paper_questions epq join public.questions q on q.id = epq.question_id
       where epq.paper_id = any($2)`,
      [ATTEMPT_ID, [OBJECTIVE_ID, THEORY_ID]],
    );
    const layout = async () => {
      await actAs(client, STUDENT_ID);
      const rows = (await client.query("select public.student_attempt_layout($1) as layout", [ATTEMPT_ID])).rows[0]?.layout as {
        questions: Array<{ followOn: boolean }>;
      };
      return rows.questions.map((q) => q.followOn).sort();
    };
    assert.deepEqual(await layout(), [false, true]);
    // Staff later move the theory question off the follow-on paper.
    await client.query("delete from public.exam_paper_questions where paper_id=$1", [THEORY_ID]);
    assert.deepEqual(await layout(), [false, true]);
  });
  if (result === "skipped") return;
});

test("students cannot use admin RPCs or write pairing and paper rows directly", async () => {
  const result = await withFixture(async (client) => {
    await actAs(client, STUDENT_ID);
    await expectError(client, "select public.admin_set_exam_paper_profile($1, null)", [COMPONENT_PAPER_ID], /ADMIN_PERMISSION_DENIED/);
    await expectError(client, "select public.admin_link_exam_paper_passage($1,'passage',null,repeat('x',60),'[]'::jsonb)", [OBJECTIVE_ID], /ADMIN_PERMISSION_DENIED/);
    await client.query("set local role authenticated");
    await expectError(client, "select public.exam_full_exam_pair_compatible(o, o) from public.exam_papers o limit 1", [], /permission denied/);
    await expectError(
      client,
      "insert into public.exam_paper_full_exam_pairs(objective_paper_id,theory_paper_id) values ($1,$2)",
      [OBJECTIVE_ID, THEORY_ID],
      /permission denied|row-level security/,
    );
    await client.query("savepoint direct");
    const updated = await client.query("update public.exam_papers set structure = null where id=$1", [COMPONENT_PAPER_ID]).catch((error: Error) => error);
    assert.ok(updated instanceof Error ? /permission denied|row-level security/.test(updated.message) : updated.rowCount === 0);
    await client.query("rollback to savepoint direct");
    await client.query("reset role");
  });
  if (result === "skipped") return;
});

test("passage link items must be objects with a question id", async () => {
  const result = await withFixture(async (client) => {
    await actAs(client, ADMIN_ID);
    const body = "A synthetic passage body that is comfortably longer than forty characters.";
    for (const items of [[1], ["x"], [{ questionId: 5 }], [{ questionId: "not-a-uuid" }], [{}]]) {
      await expectError(
        client,
        "select public.admin_link_exam_paper_passage($1,'passage',null,$2,$3::jsonb)",
        [OBJECTIVE_ID, body, JSON.stringify(items)],
        /PASSAGE_ITEMS_INVALID/,
      );
    }
  });
  if (result === "skipped") return;
});
