/**
 * Local-only SQL regression for migration 102 helpers and save/patch guards.
 * Skips unless EPS_LOCAL_DB_URL points at 127.0.0.1 / localhost (never hosted).
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const localUrl =
  process.env.EPS_LOCAL_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:55431/postgres";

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
  query: (sql: string) => Promise<{ rows: Record<string, unknown>[] }>;
};

function createLocalClient(): SqlClient {
  const require = createRequire(import.meta.url);
  const pg = require("pg") as { Client: new (config: { connectionString: string }) => SqlClient };
  return new pg.Client({ connectionString: localUrl });
}

async function withLocalClient<T>(run: (client: SqlClient) => Promise<T>): Promise<T | "skipped"> {
  if (!isLocalDb(localUrl)) return "skipped";
  const client = createLocalClient();
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

test("local option helpers reject null, non-array, missing and duplicate labels", async () => {
  const result = await withLocalClient(async (client) => {
    const rows = await client.query(
      `select
         public.import_option_labels_unique(null::jsonb) = false as a,
         public.import_option_labels_unique('null'::jsonb) = false as b,
         public.import_option_labels_unique('{"label":"A"}'::jsonb) = false as c,
         public.import_option_labels_unique('[]'::jsonb) = false as d,
         public.import_option_labels_unique('[{"label":"","text":"x"},{"label":"B","text":"y"}]'::jsonb) = false as e,
         public.import_option_labels_unique('[{"label":"A","text":"x"},{"label":"a","text":"y"}]'::jsonb) = false as f,
         public.import_option_labels_unique('[{"label":"A","text":"x"},{"label":"B","text":"y"}]'::jsonb) = true as g,
         public.import_selected_option_unambiguous('null'::jsonb, 'A') = false as h,
         public.import_selected_option_unambiguous('{"x":1}'::jsonb, 'A') = false as i,
         public.import_selected_option_unambiguous(
           '[{"label":"B","text":"1"},{"label":"C","text":"2"},{"label":"A","text":"3"},{"label":"B","text":"4"}]'::jsonb,
           'B'
         ) = false as j,
         public.import_selected_option_unambiguous(
           '[{"label":"B","text":"1"},{"label":"C","text":"2"},{"label":"A","text":"3"},{"label":"B","text":"4"}]'::jsonb,
           'C'
         ) = true as k`,
    );
    const row = rows.rows[0] ?? {};
    for (const key of Object.keys(row)) assert.equal(row[key], true, key);
    return true;
  });
  if (result === "skipped") return;
});

test("local working payload and answer-content change helpers", async () => {
  const result = await withLocalClient(async (client) => {
    const { rows } = await client.query(
      `select
         public.import_working_payload_valid(null) = false as a,
         public.import_working_payload_valid('[]'::jsonb) = false as b,
         public.import_working_payload_valid('{"questionText":"Q","options":[{"label":"A","text":"1"},{"label":"B","text":"2"}],"correctOptionLabel":"A"}'::jsonb) = true as c,
         public.import_working_payload_valid('{"questionText":"Q","options":[{"label":1,"text":"1"}]}'::jsonb) = false as d,
         public.import_working_answer_content_changed(
           '{"questionText":"Q","options":[{"label":"A","text":"1"},{"label":"B","text":"2"}],"correctOptionLabel":"A","explanation":"old"}'::jsonb,
           '{"questionText":"Q","options":[{"label":"A","text":"1"},{"label":"B","text":"2"}],"correctOptionLabel":"A","explanation":"new"}'::jsonb
         ) = false as e,
         public.import_working_answer_content_changed(
           '{"questionText":"Q","options":[{"label":"A","text":"1"},{"label":"B","text":"2"}],"correctOptionLabel":"A"}'::jsonb,
           '{"questionText":"Q2","options":[{"label":"A","text":"1"},{"label":"B","text":"2"}],"correctOptionLabel":"A"}'::jsonb
         ) = true as f`,
    );
    const row = rows[0] ?? {};
    for (const key of Object.keys(row)) assert.equal(row[key], true, key);
    return true;
  });
  if (result === "skipped") return;
});

test("local patch RPC requires revision and rejects saved_question_id / ambiguous options", async () => {
  const result = await withLocalClient(async (client) => {
    const sig = await client.query(
      `select pg_get_function_identity_arguments(oid) as args
       from pg_proc
       where pronamespace = 'public'::regnamespace
         and proname = 'admin_patch_import_item_working'`,
    );
    assert.equal(
      sig.rows[0]?.args,
      "p_item_id uuid, p_working jsonb, p_expected_updated_at timestamp with time zone, p_clear_answer_confirmed boolean",
    );

    const old = await client.query(
      `select count(*)::int as n
       from pg_proc
       where pronamespace = 'public'::regnamespace
         and proname = 'admin_patch_import_item_working'
         and pg_get_function_identity_arguments(oid) = 'p_item_id uuid, p_working jsonb, p_clear_answer_confirmed boolean'`,
    );
    assert.equal(old.rows[0]?.n, 0);

    const restage = await client.query(
      `select count(*)::int as n
       from pg_proc
       where pronamespace = 'public'::regnamespace
         and proname = 'admin_restage_mixed_import_batch'`,
    );
    assert.equal(restage.rows[0]?.n, 1);

    const saveDef = await client.query(
      `select pg_get_functiondef('public.admin_save_import_item(uuid,timestamptz,jsonb,boolean,text[],text,uuid)'::regprocedure) as def`,
    );
    assert.match(String(saveDef.rows[0]?.def ?? ""), /IMPORT_OPTIONS_AMBIGUOUS/);
    assert.match(String(saveDef.rows[0]?.def ?? ""), /import_option_labels_unique/);

    const patchDef = await client.query(
      `select pg_get_functiondef(
         'public.admin_patch_import_item_working(uuid,jsonb,timestamptz,boolean)'::regprocedure
       ) as def`,
    );
    const patchSql = String(patchDef.rows[0]?.def ?? "");
    assert.match(patchSql, /p_expected_updated_at/);
    assert.match(patchSql, /saved_question_id is not null/);
    assert.match(patchSql, /import_working_answer_content_changed/);
    return true;
  });
  if (result === "skipped") return;
});

test("local migrations include 100, 101 and 102 in order", async () => {
  const result = await withLocalClient(async (client) => {
    const { rows } = await client.query(
      `select version from supabase_migrations.schema_migrations
       where version in ('20261113180000','20261113220000','20261115120000')
       order by version`,
    );
    assert.deepEqual(
      rows.map((row) => String(row.version)),
      ["20261113180000", "20261113220000", "20261115120000"],
    );
    return rows.map((row) => String(row.version));
  });
  if (result === "skipped") return;
});
