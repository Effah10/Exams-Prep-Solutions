/**
 * Local-only RPC regression for migration 113 theory bank reuse validation.
 * Skips unless EPS_LOCAL_DB_URL points at 127.0.0.1 / localhost (never hosted).
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { lockLocalRpcFixture } from "../db/local-rpc-fixture-lock.ts";

const localUrl =
  process.env.EPS_LOCAL_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const pgRequire = createRequire(path.join(process.cwd(), "scripts", "local-016-ticket-reads-verify", "package.json"));

const BATCH_ID = "8f0ab66c-f17a-4819-97b9-f107f1271283";
const OWNER_ID = "b42545a7-93b1-4d0c-8326-1b17d68fcc26";
const SECTION_ID = "4b170501-9c32-4f32-94ae-dffc520020c5";
const PAPER_ID = "68eba5c4-44ce-4488-b0f4-3d481d4f44bb";
const Q1_ITEM_ID = "7162fe89-35aa-4529-9aea-ca78ff0ead75";
const Q1_BANK_ID = "1c2f1ec7-bb35-42e1-bbd8-18fb30f898ac";

function isLocalDb(url: string) {
  try {
    const parsed = new URL(url);
    return parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
  } catch {
    return false;
  }
}

type SqlClient = {
  connect: () => Promise<void>;
  end: () => Promise<void>;
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};

function createLocalClient(): SqlClient {
  const pg = pgRequire("pg") as { Client: new (config: { connectionString: string }) => SqlClient };
  return new pg.Client({ connectionString: localUrl });
}

async function withLocalClient<T>(run: (client: SqlClient) => Promise<T>): Promise<T | "skipped"> {
  if (!isLocalDb(localUrl)) return "skipped";
  const client = createLocalClient();
  await client.connect();
  try {
    await client.query("begin");
    await lockLocalRpcFixture(client);
    await client.query(`
      insert into auth.users(id,email,raw_user_meta_data)
      values ($1::uuid, ($1::uuid)::text || '@example.test', '{"full_name":"Theory reuse fixture"}');
    `, [OWNER_ID]);
    await client.query("update public.profiles set role='admin',is_active=true where id=$1", [OWNER_ID]);
    await client.query("select public.admin_bootstrap_membership($1,'super_admin',null,null,'{}'::text[])", [OWNER_ID]);
    await client.query(`
      insert into public.exam_papers(id,subject_id,year,title,paper_type,status,exam_body,examination,session,country_code)
      select $1,id,1993,'Disposable Government theory paper','theory','draft','Fixture Board','WASSCE','may_june','GH'
      from public.subjects order by id limit 1
    `, [PAPER_ID]);
    await client.query(`
      insert into public.import_batches(id,created_by,status,source_filename,source_bytes,source_sha256,exam_paper_id,source_kind,document_role)
      values ($1,$2,'in_review','fixture.docx',12,repeat('b',64),$3,'docx','combined')
    `, [BATCH_ID, OWNER_ID, PAPER_ID]);
    await client.query("select public.theory_import_open_write()");
    await client.query(`
      insert into public.import_batch_sections(id,batch_id,kind,ordinal,exam_paper_id)
      values ($1,$2,'theory',1,$3)
    `, [SECTION_ID, BATCH_ID, PAPER_ID]);
    await client.query(`
      with fixtures as (
        select n, case when n=1 then $1::uuid else gen_random_uuid() end as question_id,
          'Explain the function of government institution ' || n || '.' as prompt
        from generate_series(1,10) n
      ), bank as (
        insert into public.questions(id,subject_id,question_type,question_text)
        select f.question_id,p.subject_id,'theory',f.prompt from fixtures f
        cross join public.exam_papers p where p.id=$2
        returning id,question_text
      )
      insert into public.import_batch_items(id,batch_id,section_id,item_kind,sequence,source_number,extracted,working,review_state,saved_question_id)
      select case when f.n=1 then $3::uuid else gen_random_uuid() end,$4,$5,'theory',f.n,f.n,
        jsonb_build_object('prompt',b.question_text,'parts','[]'::jsonb,'suggestion','{"blocks":[{"text":"A representative model answer."}]}'::jsonb),
        jsonb_build_object('prompt',b.question_text,'parts','[]'::jsonb,'suggestion','{"blocks":[{"text":"A representative model answer."}]}'::jsonb),'saved',b.id
      from fixtures f join bank b on b.id=f.question_id
    `, [Q1_BANK_ID, PAPER_ID, Q1_ITEM_ID, BATCH_ID, SECTION_ID]);
    await client.query(`
      insert into public.theory_suggested_solutions(question_id,stable_key,extracted_content,working_content)
      select saved_question_id,'',extracted->'suggestion',working->'suggestion'
      from public.import_batch_items where batch_id=$1
    `, [BATCH_ID]);
    const fixtureClient: SqlClient = {
      connect: () => client.connect(),
      end: () => client.end(),
      query: (sql, params) => client.query(
        sql === "begin" ? "savepoint test_body" : sql === "rollback" ? "rollback to savepoint test_body" : sql,
        params,
      ),
    };
    return await run(fixtureClient);
  } finally {
    await client.query("rollback");
    await client.end();
  }
}

async function snapshot(client: SqlClient) {
  const item = await client.query(
    `select review_state, duplicate_decision, linked_question_id::text, saved_question_id::text,
            md5(coalesce(working::text, '')) as working_md5,
            updated_at::text
       from public.import_batch_items where id = $1`,
    [Q1_ITEM_ID],
  );
  const bank = await client.query(
    `select md5(coalesce(question_text, '')) as prompt_md5,
            (select count(*)::int from theory_question_parts where question_id = $1) as parts,
            (select count(*)::int from theory_suggested_solutions where question_id = $1) as solutions,
            (select count(*)::int from theory_marking_points where question_id = $1) as rubric
       from public.questions where id = $1`,
    [Q1_BANK_ID],
  );
  const membership = await client.query(
    `select count(*)::int as n from public.exam_paper_questions where paper_id = $1 and question_id = $2`,
    [PAPER_ID, Q1_BANK_ID],
  );
  return {
    item: item.rows[0],
    bank: bank.rows[0],
    membership: Number(membership.rows[0]?.n ?? 0),
  };
}

test("assert rejects same-prompt theory mismatches without writing", async () => {
  const result = await withLocalClient(async (client) => {
    const before = await snapshot(client);
    const base = await client.query(
      `select working from public.import_batch_items where id = $1`,
      [Q1_ITEM_ID],
    );
    const working = base.rows[0]?.working;
    assert.ok(working);

    const cases: { label: string; mutate: string }[] = [
      {
        label: "parts",
        mutate: `jsonb_set($1::jsonb, '{parts}', coalesce($1::jsonb -> 'parts', '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
          'stableKey', 'z', 'label', 'z', 'prompt', 'Extra mismatched part', 'order', 99, 'marks', 1, 'parts', '[]'::jsonb
        )))`,
      },
      {
        label: "answer",
        mutate: `jsonb_set($1::jsonb, '{suggestion,blocks}', coalesce($1::jsonb -> 'suggestion' -> 'blocks', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('text', 'Completely different model answer')))`,
      },
      {
        label: "marks",
        mutate: `jsonb_set($1::jsonb, '{rubric}', jsonb_build_array(jsonb_build_object('partKey', '', 'pointText', 'Extra marking point', 'marks', 9)))`,
      },
      {
        label: "figure",
        mutate: `jsonb_set(
          jsonb_set($1::jsonb, '{prompt}', to_jsonb(($1::jsonb ->> 'prompt') || E'\\n![Figure](eps-asset:deadbeef-0000-4000-8000-000000000099/assets/fig.png)')),
          '{assets}',
          jsonb_build_array(jsonb_build_object('storagePath', 'deadbeef-0000-4000-8000-000000000099/assets/fig.png', 'alt', 'Figure'))
        )`,
      },
    ];

    for (const entry of cases) {
      const mutated = await client.query(`select ${entry.mutate} as working`, [working]);
      const mutatedWorking = mutated.rows[0]?.working;
      await client.query("savepoint fingerprint_mismatch");
      await assert.rejects(
        () => client.query(`select public.theory_import_assert_bank_reuse_match($1::uuid, $2::jsonb, null)`, [Q1_BANK_ID, mutatedWorking]),
        (error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          assert.match(message, /IMPORT_LINK_CONTENT_MISMATCH/);
          return true;
        },
        entry.label,
      );
      await client.query("rollback to savepoint fingerprint_mismatch");
    }

    const after = await snapshot(client);
    assert.deepEqual(after, before);
    return true;
  });
  if (result === "skipped") return;
});

test("admin_link and save reuse paths reject mismatches and leave rows unchanged", async () => {
  const result = await withLocalClient(async (client) => {
    await client.query("begin");
    await lockLocalRpcFixture(client);
    try {
      const beforeItem = await snapshot(client);
      const base = await client.query(`select working from public.import_batch_items where id = $1`, [Q1_ITEM_ID]);
      const working = base.rows[0]?.working;
      assert.ok(working);

      const tempItemId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee1";
      const mismatched = await client.query(
        `select jsonb_set($1::jsonb, '{suggestion,blocks}', coalesce($1::jsonb -> 'suggestion' -> 'blocks', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('text', 'Link path mismatch answer'))) as working`,
        [working],
      );

      await client.query(`select public.theory_import_open_write()`);
      await client.query(
        `insert into public.import_batch_items (
           id, batch_id, section_id, item_kind, sequence, source_number, extracted, working,
           review_state, warnings, resolved_warnings, duplicate_matches, answer_confirmed
         )
         select $1, i.batch_id, i.section_id, 'theory',
                (select coalesce(max(sequence), 0) + 1 from public.import_batch_items where batch_id = i.batch_id),
                null, i.extracted, $2::jsonb, 'approved', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, false
           from public.import_batch_items i where i.id = $3`,
        [tempItemId, mismatched.rows[0]?.working, Q1_ITEM_ID],
      );

      await client.query(`select set_config('request.jwt.claim.sub', $1, true)`, [OWNER_ID]);
      await client.query(
        `select set_config('request.jwt.claims', $1, true)`,
        [JSON.stringify({ sub: OWNER_ID, role: "authenticated" })],
      );

      await client.query("savepoint link_mismatch");
      await assert.rejects(
        () =>
          client.query(
            `select public.admin_link_theory_import_item(i.id, i.updated_at, $2::uuid)
               from public.import_batch_items i where i.id = $1`,
            [tempItemId, Q1_BANK_ID],
          ),
        (error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          assert.match(message, /IMPORT_LINK_CONTENT_MISMATCH/);
          return true;
        },
      );
      await client.query("rollback to savepoint link_mismatch");

      const tempAfterLink = await client.query(
        `select review_state, duplicate_decision, linked_question_id, saved_question_id
           from public.import_batch_items where id = $1`,
        [tempItemId],
      );
      assert.equal(tempAfterLink.rows[0]?.review_state, "approved");
      assert.equal(tempAfterLink.rows[0]?.duplicate_decision, null);
      assert.equal(tempAfterLink.rows[0]?.linked_question_id, null);
      assert.equal(tempAfterLink.rows[0]?.saved_question_id, null);

      await client.query(`select public.theory_import_open_write()`);
      await client.query(
        `update public.import_batch_items
            set duplicate_decision = 'link_existing', linked_question_id = $2
          where id = $1`,
        [tempItemId, Q1_BANK_ID],
      );
      await client.query("savepoint save_mismatch");
      await assert.rejects(
        () =>
          client.query(
            `select public.admin_save_theory_import_item(i.id, i.updated_at)
               from public.import_batch_items i where i.id = $1`,
            [tempItemId],
          ),
        (error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          assert.match(message, /IMPORT_LINK_CONTENT_MISMATCH/);
          return true;
        },
      );
      await client.query("rollback to savepoint save_mismatch");

      const after = await snapshot(client);
      assert.deepEqual(after, beforeItem);
      assert.equal(
        Number(
          (
            await client.query(`select count(*)::int as n from public.exam_paper_questions where paper_id = $1 and question_id = $2`, [
              PAPER_ID,
              Q1_BANK_ID,
            ])
          ).rows[0]?.n ?? 0,
        ),
        beforeItem.membership,
      );
      return true;
    } finally {
      await client.query("rollback");
    }
  });
  if (result === "skipped") return;
});

test("recheck confirms the ten Government theory items now match full fingerprints after lead-in correction", async () => {
  const result = await withLocalClient(async (client) => {
    const before = await client.query(
      `select i.source_number,
              md5(coalesce(i.working::text,'')) as working_md5,
              md5(coalesce(q.question_text,'')) as bank_prompt_md5,
              (
                select md5(string_agg(coalesce(b->>'text',''), E'\\n' order by ord))
                from theory_suggested_solutions s
                left join lateral jsonb_array_elements(coalesce(s.working_content->'blocks','[]'::jsonb)) with ordinality t(b,ord) on true
                where s.question_id = i.saved_question_id
              ) as bank_sol_md5,
              i.review_state
         from import_batch_items i
         join questions q on q.id = i.saved_question_id
        where i.batch_id = $1 and i.item_kind = 'theory'
        order by i.source_number`,
      [BATCH_ID],
    );
    assert.equal(before.rows.length, 10);

    const diffs = await client.query(
      `with items as (
         select i.source_number, i.saved_question_id as qid, i.working, i.review_state
         from import_batch_items i
         where i.batch_id = $1 and i.item_kind = 'theory'
       )
       select i.source_number,
              i.review_state,
              public.theory_import_norm_text(public.theory_import_bank_prompt(i.working))
                = public.theory_import_norm_text(q.question_text) as prompt_match,
              (public.theory_import_working_reuse_fingerprint(i.working) -> 'parts')
                = (public.theory_import_bank_reuse_fingerprint(i.qid) -> 'parts') as parts_match,
              (public.theory_import_working_reuse_fingerprint(i.working) -> 'solutions')
                = (public.theory_import_bank_reuse_fingerprint(i.qid) -> 'solutions') as solutions_match,
              (public.theory_import_working_reuse_fingerprint(i.working) -> 'rubric')
                = (public.theory_import_bank_reuse_fingerprint(i.qid) -> 'rubric') as rubric_match,
              (public.theory_import_working_reuse_fingerprint(i.working) -> 'assets')
                = (public.theory_import_bank_reuse_fingerprint(i.qid) -> 'assets') as assets_match
         from items i
         join questions q on q.id = i.qid
        order by i.source_number`,
      [BATCH_ID],
    );

    for (const row of diffs.rows) {
      assert.equal(row.review_state, "saved", `Q${row.source_number} saved`);
      assert.equal(row.prompt_match, true, `Q${row.source_number} prompt`);
      assert.equal(row.parts_match, true, `Q${row.source_number} parts`);
      assert.equal(row.solutions_match, true, `Q${row.source_number} solutions`);
      assert.equal(row.rubric_match, true, `Q${row.source_number} rubric`);
      assert.equal(row.assets_match, true, `Q${row.source_number} assets`);
    }

    const after = await client.query(
      `select i.source_number,
              md5(coalesce(i.working::text,'')) as working_md5,
              md5(coalesce(q.question_text,'')) as bank_prompt_md5,
              (
                select md5(string_agg(coalesce(b->>'text',''), E'\\n' order by ord))
                from theory_suggested_solutions s
                left join lateral jsonb_array_elements(coalesce(s.working_content->'blocks','[]'::jsonb)) with ordinality t(b,ord) on true
                where s.question_id = i.saved_question_id
              ) as bank_sol_md5,
              i.review_state
         from import_batch_items i
         join questions q on q.id = i.saved_question_id
        where i.batch_id = $1 and i.item_kind = 'theory'
        order by i.source_number`,
      [BATCH_ID],
    );
    assert.deepEqual(after.rows, before.rows);
    return diffs.rows;
  });
  if (result === "skipped") return;
});

test("duplicate upload index blocks renamed identical files and concurrent inserts", async () => {
  const result = await withLocalClient(async (client) => {
    await client.query("begin");
    await lockLocalRpcFixture(client);
    try {
      const existing = await client.query(
        `select created_by::text, source_sha256, status
           from public.import_batches
          where id = $1`,
        [BATCH_ID],
      );
      const row = existing.rows[0];
      assert.ok(row?.source_sha256);

      const renamedFind = await client.query(
        `select id::text
           from public.import_batches
          where created_by = $1::uuid
            and source_sha256 = $2
            and status is distinct from 'abandoned'
          order by created_at desc
          limit 1`,
        [row.created_by, row.source_sha256],
      );
      assert.equal(renamedFind.rows[0]?.id, BATCH_ID);

      await client.query("savepoint renamed_dup");
      await assert.rejects(
        () =>
          client.query(
            `insert into public.import_batches (
               id, created_by, status, source_filename, source_bytes, source_sha256, source_kind, document_role
             ) values (
               gen_random_uuid(), $1::uuid, 'uploaded', 'Government-1993-RENAMED.docx', 12, $2, 'docx', 'combined'
             )`,
            [row.created_by, row.source_sha256],
          ),
        (error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          assert.match(message, /import_batches_resume_sha_idx|duplicate key/i);
          return true;
        },
      );
      await client.query("rollback to savepoint renamed_dup");

      // Concurrent path: two inserts of the same hash — second must hit the unique index.
      const sha = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
      const owner = String(row.created_by);
      await client.query(
        `insert into public.import_batches (
           id, created_by, status, source_filename, source_bytes, source_sha256, source_kind, document_role
         ) values (
           gen_random_uuid(), $1::uuid, 'uploaded', 'concurrent-a.docx', 1, $2, 'docx', 'combined'
         )`,
        [owner, sha],
      );
      await client.query("savepoint concurrent_dup");
      await assert.rejects(
        () =>
          client.query(
            `insert into public.import_batches (
               id, created_by, status, source_filename, source_bytes, source_sha256, source_kind, document_role
             ) values (
               gen_random_uuid(), $1::uuid, 'uploaded', 'concurrent-b.docx', 1, $2, 'docx', 'combined'
             )`,
            [owner, sha],
          ),
        (error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          assert.match(message, /import_batches_resume_sha_idx|duplicate key/i);
          return true;
        },
      );
      await client.query("rollback to savepoint concurrent_dup");
      return true;
    } finally {
      await client.query("rollback");
    }
  });
  if (result === "skipped") return;
});

// Silence unused fixture constants referenced by comments / future expansions.
void SECTION_ID;
