/**
 * Stage the attached 2025 WASSCE OBJECTIVES.docx into local Supabase for browser review.
 * Does not touch hosted data.
 */
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const apiUrl = "http://127.0.0.1:55430";
const databaseUrl = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const anonKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const serviceKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

const docxPath =
  process.argv[2] ||
  "C:/Users/Effah/Downloads/EXAMS PREP QUESTIONS/Integrated Science/WASSCE 2025/2025 WASSCE OBJECTIVES.docx";

const { extractDocx } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/index.ts")).href);

function workingFromExtracted(question) {
  const candidate = question.answer.status === "candidate" ? question.answer.label : null;
  return {
    questionText: question.questionText,
    options: question.options.map((option) => ({ label: option.label, text: option.text })),
    correctOptionLabel: candidate,
    explanation: question.explanation,
    topicId: null,
    difficulty: null,
    sourceLabel: question.sourceLabel,
  };
}

const bytes = new Uint8Array(fs.readFileSync(docxPath));
const sha256 = createHash("sha256").update(bytes).digest("hex");
const extracted = extractDocx(bytes);
if (extracted.status !== "ok") {
  console.error(extracted);
  process.exit(1);
}

const q1 = extracted.result.questions.find((q) => q.sourceNumber === 1);
const q2 = extracted.result.questions.find((q) => q.sourceNumber === 2);
const unresolved = extracted.result.questions.filter(
  (q) => q.answer.status !== "candidate" || q.reviewStatus === "blocked" || (q.unsupported?.length ?? 0) > 0,
);

console.log(
  JSON.stringify(
    {
      summary: extracted.result.summary,
      unresolved: unresolved.map((q) => ({
        n: q.sourceNumber,
        status: q.reviewStatus,
        answer: q.answer.status,
        warn: q.warnings.map((w) => w.code),
        unsup: q.unsupported?.map((u) => u.kind),
      })),
      q1: {
        options: q1?.options.map((o) => o.text),
        answer: q1?.answer,
        explanation: q1?.explanation?.slice(0, 160),
      },
      q2: {
        options: q2?.options.map((o) => o.text),
        answer: q2?.answer,
        explanation: q2?.explanation?.slice(0, 160),
      },
    },
    null,
    2,
  ),
);

const anon = createClient(apiUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
const service = createClient(apiUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const login = await anon.auth.signInWithPassword({
  email: "sec-admin@synthetic.test",
  password: "Sec-Admin-Test-2026!",
});
if (login.error) throw login.error;
const adminId = login.data.user.id;

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
const subject = await db.query(`select id, name from public.subjects where name ilike 'Integrated Science' limit 1`);
const scienceId = subject.rows[0]?.id;
if (!scienceId) throw new Error("Integrated Science subject missing from local seed");

const paperId = randomUUID();
const paperCols = await db.query(
  `select column_name from information_schema.columns where table_schema='public' and table_name='exam_papers'`,
);
const cols = new Set(paperCols.rows.map((r) => r.column_name));
const paperFields = ["id", "subject_id", "year", "paper_type", "status", "created_by"];
const paperValues = [paperId, scienceId, 2025, "objective", "draft", adminId];
if (cols.has("examination")) {
  paperFields.push("examination");
  paperValues.push("WASSCE");
}
if (cols.has("duration_minutes")) {
  paperFields.push("duration_minutes");
  paperValues.push(60);
}
if (cols.has("country_code")) {
  paperFields.push("country_code");
  paperValues.push("GH");
}
await db.query(
  `insert into public.exam_papers (${paperFields.join(",")}) values (${paperFields.map((_, i) => `$${i + 1}`).join(",")})`,
  paperValues,
);

// Replace any prior local resume of the same source file for this admin.
await db.query("begin");
await db.query(`select set_config('eps.import_item_internal', '1', true)`);
await db.query(`delete from public.import_batches where created_by = $1 and source_sha256 = $2`, [adminId, sha256]);
await db.query("commit");

const batchId = randomUUID();
const storagePath = `${batchId}/${sha256}.docx`;
await service.storage.from("question-imports").upload(storagePath, Buffer.from(bytes), {
  contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  upsert: true,
});

const batchCols = await db.query(
  `select column_name from information_schema.columns where table_schema='public' and table_name='import_batches'`,
);
const bcols = new Set(batchCols.rows.map((r) => r.column_name));
const batchFields = ["id", "created_by", "status", "source_filename", "source_bytes", "source_sha256", "storage_path", "exam_paper_id"];
const batchValues = [batchId, adminId, "in_review", path.basename(docxPath), bytes.byteLength, sha256, storagePath, paperId];
if (bcols.has("document_role")) {
  batchFields.push("document_role");
  batchValues.push("combined");
}
await db.query(
  `insert into public.import_batches (${batchFields.join(",")}) values (${batchFields.map((_, i) => `$${i + 1}`).join(",")})`,
  batchValues,
);

await db.query("begin");
await db.query(`select set_config('eps.import_item_internal', '1', true)`);
let seq = 0;
try {
  for (const question of extracted.result.questions) {
    seq += 1;
    const working = workingFromExtracted(question);
    await db.query(
      `insert into public.import_batch_items (
         id, batch_id, sequence, source_number, extracted, working, answer_candidate, warnings, review_state, item_kind
       ) values ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8::jsonb,'pending','objective')`,
      [
        randomUUID(),
        batchId,
        seq,
        question.sourceNumber,
        JSON.stringify(question),
        JSON.stringify(working),
        JSON.stringify(question.answer),
        JSON.stringify(question.warnings ?? []),
      ],
    );
  }
  await db.query("commit");
} catch (error) {
  await db.query("rollback");
  throw error;
}

await db.end();
const out = { batchId, paperId, reviewUrl: `http://127.0.0.1:3000/admin/questions/import/${batchId}` };
fs.writeFileSync(path.join(root, "tmp/redesign-screenshots/wassce-2025-batch.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out));
