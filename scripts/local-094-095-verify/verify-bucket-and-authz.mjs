/**
 * Verify question-imports bucket config + unauthorised access denials.
 * Local only.
 */
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const databaseUrl =
  process.env.EPS_LOCAL_SUPABASE_DB_URL ||
  process.env.LOCAL_SUPABASE_DB_URL ||
  "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const apiUrl = process.env.EPS_LOCAL_SUPABASE_API_URL || "http://127.0.0.1:55430";
const anonKey =
  process.env.EPS_LOCAL_SUPABASE_ANON_KEY ||
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const serviceKey =
  process.env.EPS_LOCAL_SUPABASE_SERVICE_KEY ||
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

if (!/127\.0\.0\.1|localhost/.test(databaseUrl)) throw new Error("Refusing non-local database URL");

const results = [];
const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
try {
  const bucket = (
    await db.query(
      "select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'question-imports'",
    )
  ).rows[0];
  results.push({
    check: "bucket_exists",
    ok: Boolean(bucket),
    detail: bucket ?? null,
  });
  results.push({
    check: "bucket_private",
    ok: bucket?.public === false,
    detail: { public: bucket?.public ?? null },
  });
  results.push({
    check: "bucket_20mb",
    ok: Number(bucket?.file_size_limit) === 20971520,
    detail: { file_size_limit: bucket?.file_size_limit ?? null },
  });
  const mimes = bucket?.allowed_mime_types ?? [];
  results.push({
    check: "bucket_allows_pdf_docx",
    ok: mimes.includes("application/pdf") && mimes.includes("application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
    detail: { allowed_mime_types: mimes },
  });

  const cols = (
    await db.query(
      `select column_name from information_schema.columns
       where table_schema='public' and table_name='import_batches'
         and column_name in ('source_kind','document_role','answer_key','answer_match_summary')
       order by column_name`,
    )
  ).rows.map((row) => row.column_name);
  results.push({
    check: "095_columns",
    ok: cols.length === 4,
    detail: cols,
  });

  // Probe unread count uses viewed_at (094).
  const unreadDef = (
    await db.query("select pg_get_functiondef('public.student_unread_result_count()'::regprocedure) as def")
  ).rows[0]?.def ?? "";
  results.push({
    check: "094_unread_uses_viewed_at",
    ok: /v\.viewed_at is null/.test(unreadDef) && !/progress_acknowledged_at is null/.test(unreadDef),
    detail: { hasViewedAt: /v\.viewed_at is null/.test(unreadDef) },
  });

  const allHistory = (
    await db.query(
      `select pg_get_functiondef(p.oid) as def
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'student_progress_history'`,
    )
  ).rows.map((row) => row.def);
  const historyBody = allHistory.find((def) => def.includes("'sortAt'")) ?? "";
  results.push({
    check: "094_history_returns_sortAt",
    ok: /'sortAt'/.test(historyBody) && /order by sort_at desc nulls last/.test(historyBody),
    detail: {
      hasSortAt: /'sortAt'/.test(historyBody),
      hasOrder: /order by sort_at desc nulls last/.test(historyBody),
      overloadCount: allHistory.length,
    },
  });
} finally {
  await db.end();
}

const anon = createClient(apiUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
const service = createClient(apiUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

const probePath = `authz-probe/${crypto.randomUUID()}.pdf`;
const tinyPdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n", "utf8");

const anonUpload = await anon.storage.from("question-imports").upload(probePath, tinyPdf, {
  contentType: "application/pdf",
  upsert: false,
});
results.push({
  check: "anon_cannot_upload_imports",
  ok: Boolean(anonUpload.error),
  detail: { error: anonUpload.error?.message ?? null },
});

const anonReadBatches = await anon.from("import_batches").select("id").limit(1);
results.push({
  check: "anon_cannot_read_import_batches",
  ok: Boolean(anonReadBatches.error) || (anonReadBatches.data?.length ?? 0) === 0,
  detail: { error: anonReadBatches.error?.message ?? null, rows: anonReadBatches.data?.length ?? 0 },
});

const serviceUpload = await service.storage.from("question-imports").upload(probePath, tinyPdf, {
  contentType: "application/pdf",
  upsert: false,
});
results.push({
  check: "service_can_upload_for_signed_path",
  ok: !serviceUpload.error,
  detail: { error: serviceUpload.error?.message ?? null, path: probePath },
});
if (!serviceUpload.error) {
  await service.storage.from("question-imports").remove([probePath]);
}

const failed = results.filter((item) => !item.ok);
console.log(JSON.stringify({ ok: failed.length === 0, results, failed }, null, 2));
process.exitCode = failed.length ? 1 : 0;
