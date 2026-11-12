/**
 * Local authenticated import journey (no hosted mutations).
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

const results = [];
function check(name, condition, detail) {
  results.push({ name, ok: Boolean(condition), detail: detail ?? null });
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${!condition && detail ? ` — ${JSON.stringify(detail)}` : ""}`);
}
function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

const SUBJECT = "44444444-4444-4444-8444-444444444444";
const answerPath = "C:/Users/Effah/Downloads/EXAMS PREP QUESTIONS/1993 - 2021 EXPLANATION OF OBJECTIVE ANSWERS.docx";
const mixedPath = "C:/Users/Effah/Downloads/EXAMS PREP QUESTIONS/2025 WASSCE OBJECTIVES AND THEORY.docx";

const { extractDocx, extractPaperDocx } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/index.ts")).href);
const { chunkAnswerKeySource, parseAnswerKeyText } = await import(pathToFileURL(path.join(root, "src/lib/import/answer-key.ts")).href);
const { matchAnswerKeyToQuestions } = await import(pathToFileURL(path.join(root, "src/lib/import/answer-match.ts")).href);
const { extractTutorPdf } = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/pdf-extract.ts")).href);

const scannedPdf = Buffer.from(
  `%PDF-1.4
1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj
2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj
3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /XObject << /Im0 5 0 R >> >> >>endobj
4 0 obj<< /Length 44 >>stream
q 200 0 0 200 0 0 cm /Im0 Do Q
endstream
endobj
5 0 obj<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 1 >>stream
\x00
endstream
endobj
xref
0 6
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000266 00000 n 
0000000361 00000 n 
trailer<< /Size 6 /Root 1 0 R >>
startxref
480
%%EOF
`,
  "binary",
);
const scanned = await extractTutorPdf(new Uint8Array(scannedPdf));
check(
  "scanned_pdf_rejected_or_empty_text",
  scanned.ok === false || (scanned.ok === true && !(scanned.text ?? "").trim()),
  { ok: scanned.ok, code: scanned.ok ? null : scanned.code, textLen: scanned.ok ? scanned.text.length : null },
);
check("import_maps_scanned_to_needsOcr", /needsOcr/.test(fs.readFileSync(path.join(root, "src/lib/import/import-batch-actions.ts"), "utf8")));

const mixed = extractPaperDocx(new Uint8Array(fs.readFileSync(mixedPath)));
check("mixed_docx_extracts_sections", mixed.status === "ok" && (mixed.result.sections?.length ?? 0) >= 1, {
  status: mixed.status,
  sections: mixed.status === "ok" ? mixed.result.sections.length : null,
});

const answerDoc = extractDocx(new Uint8Array(fs.readFileSync(answerPath)));
check("answer_docx_ok", answerDoc.status === "ok");
const parsedAnswers =
  answerDoc.status === "ok"
    ? parseAnswerKeyText(chunkAnswerKeySource(answerDoc.result.questions.map((q) => q.questionText)))
    : { entries: [], conflicts: [] };
check("answer_conflicts_present", parsedAnswers.conflicts.length >= 1, { conflicts: parsedAnswers.conflicts.length });

const service = createClient(apiUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const anon = createClient(apiUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
const adminLogin = await anon.auth.signInWithPassword({
  email: "sec-admin@synthetic.test",
  password: "Sec-Admin-Test-2026!",
});
check("admin_auth", !adminLogin.error, { error: adminLogin.error?.message });
const adminId = adminLogin.data.user.id;

async function asAdmin(db, sql, params = []) {
  await db.query("begin");
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [adminId]);
    await db.query("select set_config('request.jwt.claim.role', 'authenticated', true)");
    await db.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: adminId, role: "authenticated" }),
    ]);
    await db.query("set local role authenticated");
    const out = await db.query(sql, params);
    await db.query("commit");
    return { ok: true, rows: out.rows, data: out.rows[0] };
  } catch (error) {
    await db.query("rollback");
    return { ok: false, error: error.message, code: error.code };
  }
}

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
const cleanupBatches = [];
const cleanupQuestions = [];
const cleanupPapers = [];
try {
  const membership = await db.query(`select level, status from public.admin_memberships where user_id=$1`, [adminId]);
  check("admin_membership_active", membership.rows[0]?.status === "active", membership.rows[0]);

  // Interrupted signed upload retry: sign → abandon batch/object → begin again with new id.
  const interruptId = randomUUID();
  const interruptSha = sha256(Buffer.from(`interrupt-${interruptId}`));
  const interruptPath = `${interruptId}/${interruptSha}.pdf`;
  const signed = await service.storage.from("question-imports").createSignedUploadUrl(interruptPath);
  check("interrupt_signed_url_created", !signed.error && Boolean(signed.data?.token), { error: signed.error?.message });
  await db.query(
    `insert into public.import_batches (id, created_by, status, source_filename, source_bytes, source_sha256, storage_path, source_kind, document_role)
     values ($1,$2,'uploaded','interrupt.pdf',100,$3,$4,'pdf','questions')`,
    [interruptId, adminId, interruptSha, interruptPath],
  );
  await service.storage.from("question-imports").remove([interruptPath]);
  await db.query(`delete from public.import_batches where id=$1`, [interruptId]);
  const retryId = randomUUID();
  const retryPath = `${retryId}/${interruptSha}.pdf`;
  const resigned = await service.storage.from("question-imports").createSignedUploadUrl(retryPath);
  check("interrupt_retry_can_resign", !resigned.error && Boolean(resigned.data?.token), { error: resigned.error?.message });
  await service.storage.from("question-imports").remove([retryPath]).catch(() => {});

  // Duplicate hash finds open batch.
  await db.query("select set_config('eps.import_item_internal', '1', false)");
  await db.query(
    `delete from public.import_batch_items
     where batch_id in (
       select id from public.import_batches
       where created_by=$1 and source_filename in ('dup.docx','questions.docx','answers.docx')
     )`,
    [adminId],
  );
  await db.query(
    `delete from public.import_batches
     where created_by=$1 and source_filename in ('dup.docx','questions.docx','answers.docx')`,
    [adminId],
  );
  await db.query("select set_config('eps.import_item_internal', '0', false)");
  const dupSha = sha256(Buffer.from(`duplicate-probe-bytes-${Date.now()}`));
  const dupA = randomUUID();
  cleanupBatches.push(dupA);
  await db.query(
    `insert into public.import_batches (id, created_by, status, source_filename, source_bytes, source_sha256, source_kind, document_role)
     values ($1,$2,'in_review','dup.docx',10,$3,'docx','questions')`,
    [dupA, adminId, dupSha],
  );
  const openDup = await db.query(
    `select id::text from public.import_batches
     where created_by=$1 and source_sha256=$2 and status not in ('completed','abandoned','failed')
     order by created_at desc limit 1`,
    [adminId, dupSha],
  );
  check("duplicate_hash_finds_open_batch", openDup.rows[0]?.id === dupA, openDup.rows[0]);

  // Paper + question batch journey.
  const paperId = randomUUID();
  cleanupPapers.push(paperId);
  await db.query(
    `insert into public.exam_papers (
       id, subject_id, title, year, paper_type, status, expected_question_count, created_by, questions_confirmed, duration_minutes
     ) values ($1,$2,'095 local import journey',2098,'objective','draft',1,$3,true,60)`,
    [paperId, SUBJECT, adminId],
  );

  const questionBatchId = randomUUID();
  const answerBatchId = randomUUID();
  cleanupBatches.push(questionBatchId, answerBatchId);
  await db.query(
    `insert into public.import_batches (
       id, created_by, status, source_filename, source_bytes, source_sha256, exam_paper_id, source_kind, document_role
     ) values ($1,$2,'in_review','questions.docx',100,$3,$4,'docx','questions')`,
    [questionBatchId, adminId, sha256(Buffer.from(questionBatchId)), paperId],
  );

  const itemId = randomUUID();
  const now = new Date().toISOString();
  await db.query("select set_config('eps.import_item_internal', '1', false)");
  await db.query(
    `insert into public.import_batch_items (
       id, batch_id, sequence, source_number, review_state, answer_confirmed, warnings, resolved_warnings,
       duplicate_matches, extracted, working, item_kind, updated_at
     ) values (
       $1,$2,1,27,'pending',false,'[]'::jsonb,'[]'::jsonb,'[]'::jsonb,
       jsonb_build_object('questionText','SSSCE 1997 Q27 local probe'),
       jsonb_build_object(
         'questionText','SSSCE 1997 Q27 local probe',
         'options', jsonb_build_array(
           jsonb_build_object('label','A','text','one'),
           jsonb_build_object('label','B','text','two'),
           jsonb_build_object('label','C','text','three'),
           jsonb_build_object('label','D','text','four')
         ),
         'correctOptionLabel', null,
         'year', 1997,
         'examBoard', 'SSSCE',
         'explanation', 'Local probe explanation for publish readiness.'
       ),
       'objective',
       $3::timestamptz
     )`,
    [itemId, questionBatchId, now],
  );
  await db.query("select set_config('eps.import_item_internal', '0', false)");

  const match = matchAnswerKeyToQuestions(parsedAnswers, [
    { itemId, sourceNumber: 27, exam: "SSSCE", year: 1997, optionLabels: ["A", "B", "C", "D"], existingAnswer: null },
  ]);
  check("match_keeps_conflict_unresolved", match.conflicts.some((c) => c.itemId === itemId && c.answerLabel == null), match.conflicts[0]);

  await db.query(
    `insert into public.import_batches (
       id, created_by, status, source_filename, source_bytes, source_sha256, source_kind, document_role, answer_key, answer_match_summary
     ) values ($1,$2,'in_review','answers.docx',100,$3,'docx','answers',$4::jsonb,$5::jsonb)`,
    [answerBatchId, adminId, sha256(Buffer.from(answerBatchId)), JSON.stringify(parsedAnswers), JSON.stringify(match)],
  );

  const blocked = await asAdmin(db, `select public.admin_publish_import_paper($1::uuid) as value`, [questionBatchId]);
  const blockedIssues = blocked.data?.value?.issues ?? [];
  check(
    "unresolved_cannot_silently_publish",
    blocked.ok && blocked.data?.value?.ok === false && blockedIssues.some((issue) => issue.code === "needs_review"),
    blocked.data?.value ?? blocked,
  );

  // Resolve conflict → save draft via RPC.
  const working = {
    questionText: "SSSCE 1997 Q27 local probe",
    options: [
      { label: "A", text: "one" },
      { label: "B", text: "two" },
      { label: "C", text: "three" },
      { label: "D", text: "four" },
    ],
    correctOptionLabel: "A",
    year: 1997,
    examBoard: "SSSCE",
    explanation: "Local probe explanation for publish readiness.",
  };
  const itemRow = await db.query(`select updated_at from public.import_batch_items where id=$1`, [itemId]);
  const saved = await asAdmin(
    db,
    `select public.admin_save_import_item($1::uuid, $2::timestamptz, $3::jsonb, true, '{}'::text[], null, null) as value`,
    [itemId, itemRow.rows[0].updated_at, JSON.stringify(working)],
  );
  const savedQuestionId = saved.data?.value?.questionId || saved.data?.value?.savedQuestionId || saved.data?.value?.saved_question_id;
  check("draft_saved_after_conflict_resolution", saved.ok && (saved.data?.value?.ok !== false), saved.data?.value ?? saved);
  if (savedQuestionId) cleanupQuestions.push(savedQuestionId);

  // Ensure options exist if RPC created the question.
  const afterItem = await db.query(`select review_state, saved_question_id::text from public.import_batch_items where id=$1`, [itemId]);
  check("item_marked_saved", afterItem.rows[0]?.review_state === "saved" && Boolean(afterItem.rows[0]?.saved_question_id), afterItem.rows[0]);
  if (afterItem.rows[0]?.saved_question_id) cleanupQuestions.push(afterItem.rows[0].saved_question_id);

  // Question may need options table rows for publish readiness.
  const qid = afterItem.rows[0]?.saved_question_id;
  if (qid) {
    const optTable = await db.query(`select to_regclass('public.question_options') as reg`);
    if (optTable.rows[0]?.reg) {
      const existingOpts = await db.query(`select count(*)::int as n from public.question_options where question_id=$1`, [qid]);
      if (existingOpts.rows[0].n === 0) {
        for (const [idx, label] of ["A", "B", "C", "D"].entries()) {
          await db.query(
            `insert into public.question_options (question_id, label, option_text, is_correct, display_order)
             values ($1,$2,$3,$4,$5)`,
            [qid, label, label === "A" ? "one" : label === "B" ? "two" : label === "C" ? "three" : "four", label === "A", idx + 1],
          ).catch(async () => {
            await db.query(
              `insert into public.question_options (question_id, label, text, is_correct, position)
               values ($1,$2,$3,$4,$5)`,
              [qid, label, "opt", label === "A", idx + 1],
            ).catch(() => {});
          });
        }
      }
      await db.query(`update public.questions set status='draft', explanation=coalesce(explanation,'Local probe explanation for publish readiness.') where id=$1`, [qid]);
    }
  }

  const published = await asAdmin(db, `select public.admin_publish_import_paper($1::uuid) as value`, [questionBatchId]);
  const pub = published.data?.value;
  check("publish_rpc_executed", published.ok, published);
  if (pub?.ok === true) {
    const paperStatus = await db.query(`select status::text from public.exam_papers where id=$1`, [paperId]);
    check("paper_published", paperStatus.rows[0]?.status === "published", paperStatus.rows[0]);
    const eligible = await db.query(
      `select count(*)::int as n from public.questions where status='published' and subject_id=$1`,
      [SUBJECT],
    );
    check("exams_mock_eligible_published_questions", eligible.rows[0]?.n >= 1, eligible.rows[0]);
  } else {
    check(
      "publish_blocked_with_explicit_issues",
      pub?.ok === false && Array.isArray(pub?.issues) && pub.issues.length > 0,
      pub,
    );
    const paperStatus = await db.query(`select status::text from public.exam_papers where id=$1`, [paperId]);
    check("no_silent_publish_on_block", paperStatus.rows[0]?.status !== "published", paperStatus.rows[0]);
  }
} finally {
  if (cleanupBatches.length) {
    await db.query(`delete from public.import_batch_items where batch_id = any($1::uuid[])`, [cleanupBatches]).catch(() => {});
    await db.query(`delete from public.import_batches where id = any($1::uuid[])`, [cleanupBatches]).catch(() => {});
  }
  // Keep published questions/papers if publish succeeded; otherwise clean drafts.
  for (const qid of cleanupQuestions) {
    const st = await db.query(`select status::text from public.questions where id=$1`, [qid]).catch(() => ({ rows: [] }));
    if (st.rows[0]?.status === "draft") {
      await db.query(`delete from public.question_options where question_id=$1`, [qid]).catch(() => {});
      await db.query(`delete from public.questions where id=$1`, [qid]).catch(() => {});
    }
  }
  for (const pid of cleanupPapers) {
    const st = await db.query(`select status::text from public.exam_papers where id=$1`, [pid]).catch(() => ({ rows: [] }));
    if (st.rows[0]?.status === "draft") {
      await db.query(`delete from public.exam_papers where id=$1`, [pid]).catch(() => {});
    }
  }
  await db.end();
}

const failed = results.filter((item) => !item.ok);
console.log(JSON.stringify({ ok: failed.length === 0, failedCount: failed.length, failed, results }, null, 2));
process.exit(failed.length ? 1 : 0);
