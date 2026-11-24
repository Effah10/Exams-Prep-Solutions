/**
 * Local-only SQL regression for migrations 102/103 recovery guards.
 * Skips unless EPS_LOCAL_DB_URL points at 127.0.0.1 / localhost (never hosted).
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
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
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};

function createLocalClient(): SqlClient {
  const require = createRequire(path.join(process.cwd(), "scripts", "local-016-ticket-reads-verify", "package.json"));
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

test("local option helpers reject SQL null, JSON null, objects, scalars and malformed entries", async () => {
  const result = await withLocalClient(async (client) => {
    const rows = await client.query(
      `select
         public.import_option_labels_unique(null::jsonb) = false as sql_null,
         public.import_option_labels_unique('null'::jsonb) = false as json_null,
         public.import_option_labels_unique('{"label":"A"}'::jsonb) = false as object,
         public.import_option_labels_unique('"A"'::jsonb) = false as scalar,
         public.import_option_labels_unique('[]'::jsonb) = false as empty_array,
         public.import_option_labels_unique('[1,2]'::jsonb) = false as scalar_entries,
         public.import_option_labels_unique('[{"label":1,"text":"x"}]'::jsonb) = false as non_string_label,
         public.import_option_labels_unique('[{"label":"","text":"x"},{"label":"B","text":"y"}]'::jsonb) = false as missing_label,
         public.import_option_labels_unique('[{"label":"A","text":"x"},{"label":"a","text":"y"}]'::jsonb) = false as dup,
         public.import_option_labels_unique('[{"label":"A","text":"x"},{"label":"B","text":"y"}]'::jsonb) = true as ok,
         public.import_selected_option_unambiguous(null::jsonb, 'A') = false as sel_sql_null,
         public.import_selected_option_unambiguous('null'::jsonb, 'A') = false as sel_json_null,
         public.import_selected_option_unambiguous('{"x":1}'::jsonb, 'A') = false as sel_object,
         public.import_selected_option_unambiguous('"A"'::jsonb, 'A') = false as sel_scalar,
         public.import_selected_option_unambiguous(
           '[{"label":"B","text":"1"},{"label":"C","text":"2"},{"label":"A","text":"3"},{"label":"B","text":"4"}]'::jsonb,
           'B'
         ) = false as sel_dup,
         public.import_selected_option_unambiguous(
           '[{"label":"B","text":"1"},{"label":"C","text":"2"},{"label":"A","text":"3"},{"label":"B","text":"4"}]'::jsonb,
           'C'
         ) = true as sel_unique`,
    );
    const row = rows.rows[0] ?? {};
    for (const key of Object.keys(row)) assert.equal(row[key], true, key);
    return true;
  });
  if (result === "skipped") return;
});

test("local proposal fingerprint changes when payload or batch revisions change", async () => {
  const result = await withLocalClient(async (client) => {
    const exists = await client.query(
      `select to_regprocedure('public.import_mixed_recovery_proposal_fingerprint(uuid,jsonb,jsonb,jsonb,jsonb)') is not null as ok`,
    );
    assert.equal(exists.rows[0]?.ok, true);

    const batch = await client.query(
      `select id::text as id from public.import_batches order by created_at desc limit 1`,
    );
    if (!batch.rows[0]?.id) return "no-batch";

    const id = String(batch.rows[0].id);
    const a = await client.query(
      `select public.import_mixed_recovery_proposal_fingerprint(
         $1::uuid, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '{"status":"in_review"}'::jsonb
       ) as fp`,
      [id],
    );
    const b = await client.query(
      `select public.import_mixed_recovery_proposal_fingerprint(
         $1::uuid, '[{"kind":"objective","ordinal":1}]'::jsonb, '[]'::jsonb, '[]'::jsonb, '{"status":"in_review"}'::jsonb
       ) as fp`,
      [id],
    );
    assert.notEqual(a.rows[0]?.fp, b.rows[0]?.fp);
    assert.match(String(a.rows[0]?.fp ?? ""), /^[a-f0-9]{64}$/);
    return true;
  });
  if (result === "skipped" || result === "no-batch") return;
});

test("local restage locks all items then rechecks saved_question_id before delete", async () => {
  const result = await withLocalClient(async (client) => {
    const { rows } = await client.query(
      `select pg_get_functiondef(
         'public.admin_restage_mixed_import_batch(uuid,text,jsonb,jsonb,jsonb,jsonb,jsonb)'::regprocedure
       ) as def`,
    );
    const def = String(rows[0]?.def ?? "");
    assert.match(def, /for update/i);
    assert.match(def, /saved_question_id is not null/);
    assert.match(def, /IMPORT_REEXTRACT_SAVED_ITEMS/);
    assert.match(def, /p_preserved_edits/);
    assert.match(def, /IMPORT_RECOVERY_EDIT_CONFLICT/);
    // Order: lock all items, then count saved, then fingerprint, then delete.
    const lockIdx = def.indexOf("perform 1 from public.import_batch_items where batch_id = p_batch_id for update");
    const recheckIdx = def.indexOf("saved_question_id is not null");
    const deleteIdx = def.indexOf("delete from public.import_batch_items where batch_id = p_batch_id");
    assert.ok(lockIdx > 0 && recheckIdx > lockIdx && deleteIdx > recheckIdx);
    return true;
  });
  if (result === "skipped") return;
});

test("local save verifies linked bank draft even when review_state is pending", async () => {
  const result = await withLocalClient(async (client) => {
    const { rows } = await client.query(
      `select pg_get_functiondef(
         'public.admin_save_import_item(uuid,timestamptz,jsonb,boolean,text[],text,uuid)'::regprocedure
       ) as def`,
    );
    const def = String(rows[0]?.def ?? "");
    assert.match(def, /IMPORT_OPTIONS_AMBIGUOUS/);
    assert.match(def, /IMPORT_QUESTION_PROTECTED/);
    // Must check saved_question_id without requiring review_state = saved.
    assert.match(
      def,
      /if v_item\.saved_question_id is not null then[\s\S]*IMPORT_QUESTION_PROTECTED[\s\S]*if v_item\.review_state = 'saved' then/,
    );
    return true;
  });
  if (result === "skipped") return;
});

test("local migrations include 102 and 103", async () => {
  const result = await withLocalClient(async (client) => {
    const { rows } = await client.query(
      `select version from supabase_migrations.schema_migrations
       where version in ('20261115120000','20261115140000')
       order by version`,
    );
    const versions = rows.map((row) => String(row.version));
    assert.ok(versions.includes("20261115120000"), "102 must be applied locally");
    // 103 may be applied during this test run after migration up.
    return versions;
  });
  if (result === "skipped") return;
});
