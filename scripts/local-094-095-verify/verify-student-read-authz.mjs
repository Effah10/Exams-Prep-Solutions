/**
 * Prove authenticated students cannot READ import records, answer keys, or private source files.
 * Upload denial alone is insufficient.
 */
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");

const apiUrl = process.env.EPS_LOCAL_SUPABASE_API_URL || "http://127.0.0.1:55430";
const databaseUrl =
  process.env.EPS_LOCAL_SUPABASE_DB_URL ||
  process.env.LOCAL_SUPABASE_DB_URL ||
  "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const anonKey =
  process.env.EPS_LOCAL_SUPABASE_ANON_KEY ||
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const serviceKey =
  process.env.EPS_LOCAL_SUPABASE_SERVICE_KEY ||
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

if (!/127\.0\.0\.1|localhost/.test(apiUrl) || !/127\.0\.0\.1|localhost/.test(databaseUrl)) {
  throw new Error("Refusing non-local URLs");
}

const results = [];
function check(name, condition, detail) {
  results.push({ name, ok: Boolean(condition), detail: detail ?? null });
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${!condition && detail ? ` — ${JSON.stringify(detail)}` : ""}`);
}

const studentEmail = "sec-student-a@synthetic.test";
const studentPassword = "Sec-Student-A-2026!";
const adminEmail = "sec-admin@synthetic.test";
const adminPassword = "Sec-Admin-Test-2026!";

const service = createClient(apiUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const studentAuth = createClient(apiUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
const adminAuth = createClient(apiUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });

const studentLogin = await studentAuth.auth.signInWithPassword({ email: studentEmail, password: studentPassword });
check("student_login", !studentLogin.error && Boolean(studentLogin.data.session?.access_token), {
  error: studentLogin.error?.message ?? null,
});
const student = createClient(apiUrl, anonKey, {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { headers: { Authorization: `Bearer ${studentLogin.data.session.access_token}` } },
});

const adminLogin = await adminAuth.auth.signInWithPassword({ email: adminEmail, password: adminPassword });
check("admin_login", !adminLogin.error && Boolean(adminLogin.data.session?.access_token), {
  error: adminLogin.error?.message ?? null,
});

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
const batchId = randomUUID();
const objectPath = `${batchId}/read-authz-probe.pdf`;
const pdfBytes = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n", "utf8");
const sha = createHash("sha256").update(pdfBytes).digest("hex");

try {
  const membership = await db.query(
    `select level, status from public.admin_memberships where user_id = $1`,
    [adminLogin.data.user.id],
  );
  check("admin_membership_active", membership.rows[0]?.status === "active", membership.rows[0]);

  const upload = await service.storage.from("question-imports").upload(objectPath, pdfBytes, {
    contentType: "application/pdf",
    upsert: true,
  });
  check("service_seed_private_object", !upload.error, { error: upload.error?.message ?? null });

  await db.query(
    `insert into public.import_batches (
       id, created_by, status, source_filename, source_bytes, source_sha256, storage_path,
       source_kind, document_role, answer_key, answer_match_summary
     ) values (
       $1::uuid, $2::uuid, 'in_review', 'read-authz-probe.pdf', $3, $4, $5,
       'pdf', 'answers',
       jsonb_build_object('entries', jsonb_build_array(jsonb_build_object('answerLabel','A','questionNumber',1))),
       jsonb_build_object('conflicts', jsonb_build_array(jsonb_build_object('itemId','q1')))
     )`,
    [batchId, adminLogin.data.user.id, pdfBytes.byteLength, sha, objectPath],
  );

  const studentBatch = await student.from("import_batches").select("id, answer_key, answer_match_summary, storage_path, document_role").eq("id", batchId);
  check(
    "student_cannot_read_import_batch_row",
    !studentBatch.error && (studentBatch.data?.length ?? 0) === 0,
    { error: studentBatch.error?.message ?? null, rows: studentBatch.data?.length ?? 0, data: studentBatch.data },
  );

  const studentItems = await student.from("import_batch_items").select("id, working, answer_confirmed").eq("batch_id", batchId);
  check(
    "student_cannot_read_import_items",
    !studentItems.error && (studentItems.data?.length ?? 0) === 0,
    { error: studentItems.error?.message ?? null, rows: studentItems.data?.length ?? 0 },
  );

  const studentDownload = await student.storage.from("question-imports").download(objectPath);
  check("student_cannot_download_private_source_file", Boolean(studentDownload.error), {
    error: studentDownload.error?.message ?? null,
    gotBytes: studentDownload.data ? true : false,
  });

  const studentList = await student.storage.from("question-imports").list(batchId, { limit: 10 });
  const listed = studentList.data ?? [];
  check(
    "student_cannot_list_private_source_objects",
    Boolean(studentList.error) || listed.length === 0,
    { error: studentList.error?.message ?? null, listed: listed.map((item) => item.name) },
  );

  // Positive control: service role can still read the object and the admin row exists.
  const serviceDownload = await service.storage.from("question-imports").download(objectPath);
  check("service_can_read_private_source_file", !serviceDownload.error && Boolean(serviceDownload.data), {
    error: serviceDownload.error?.message ?? null,
  });
  const adminRow = await db.query(`select answer_key is not null as has_key from public.import_batches where id = $1`, [batchId]);
  check("admin_row_still_has_answer_key", adminRow.rows[0]?.has_key === true, adminRow.rows[0]);
} finally {
  await db.query(`delete from public.import_batches where id = $1`, [batchId]).catch(() => {});
  await service.storage.from("question-imports").remove([objectPath]).catch(() => {});
  await db.end();
  await studentAuth.auth.signOut().catch(() => {});
  await adminAuth.auth.signOut().catch(() => {});
}

const failed = results.filter((item) => !item.ok);
console.log(JSON.stringify({ ok: failed.length === 0, failed, results }, null, 2));
process.exit(failed.length ? 1 : 0);
