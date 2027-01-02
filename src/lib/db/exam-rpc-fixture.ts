/** Disposable local database fixture shared by the examination RPC tests. Everything is rolled back. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { lockLocalRpcFixture } from "./local-rpc-fixture-lock.ts";

const localUrl = process.env.EPS_LOCAL_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const pgRequire = createRequire(path.join(process.cwd(), "scripts", "local-016-ticket-reads-verify", "package.json"));

export const ADMIN_ID = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaa1";
export const STUDENT_ID = "bbbbbbbb-2222-4222-8222-bbbbbbbbbbb2";
export const OTHER_ID = "cccccccc-3333-4333-8333-ccccccccccc3";
export const PART_A = "d1111111-1111-4111-8111-1111111111a1";
export const PART_B = "d1111111-1111-4111-8111-1111111111b1";
export const THEORY = "d1111111-1111-4111-8111-1111111111c1";
export const DRAFT = "d1111111-1111-4111-8111-1111111111d1";

export type SqlClient = {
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

export async function actAs(client: SqlClient, userId: string) {
  await client.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
  await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId, role: "authenticated" })]);
}

export async function expectError(client: SqlClient, sql: string, params: unknown[], message: RegExp) {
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

export async function withFixture(run: (client: SqlClient) => Promise<void>): Promise<"skipped" | void> {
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
