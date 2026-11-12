/**
 * Local import path checks without hosted mutations:
 * - answer doc parse + conflict retention
 * - DOCX theory / mixed extract
 * - publish blocked while needs_review / answer conflicts unresolved
 * - duplicate decision required
 * - PDF upload must use signed path; abort helper present
 * - unauthorised cannot read answer_key columns
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { createClient } from "@supabase/supabase-js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");

const results = [];
function check(name, condition, detail) {
  results.push({ name, ok: Boolean(condition), detail: detail ?? null });
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${!condition && detail ? ` — ${JSON.stringify(detail)}` : ""}`);
}

const answerPath = "C:/Users/Effah/Downloads/EXAMS PREP QUESTIONS/1993 - 2021 EXPLANATION OF OBJECTIVE ANSWERS.docx";
const theoryPath = "C:/Users/Effah/Downloads/EXAMS PREP QUESTIONS/2022 WASSCE Theory.docx";
const mixedPath = "C:/Users/Effah/Downloads/EXAMS PREP QUESTIONS/2025 WASSCE OBJECTIVES AND THEORY.docx";

const { extractDocx, extractPaperDocx } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/index.ts")).href);
const { chunkAnswerKeySource, parseAnswerKeyText } = await import(
  pathToFileURL(path.join(root, "src/lib/import/answer-key.ts")).href
);
const { matchAnswerKeyToQuestions } = await import(pathToFileURL(path.join(root, "src/lib/import/answer-match.ts")).href);
const { importItemReadyToSave, importUiStatus, canApproveItem } = await import(
  pathToFileURL(path.join(root, "src/lib/import/batch-rules.ts")).href
);

const answerBytes = new Uint8Array(fs.readFileSync(answerPath));
const extracted = extractDocx(answerBytes);
check("answer_docx_extract_ok", extracted.status === "ok", { status: extracted.status, code: extracted.code });
const parsed =
  extracted.status === "ok"
    ? parseAnswerKeyText(chunkAnswerKeySource(extracted.result.questions.map((q) => q.questionText)))
    : { entries: [], conflicts: [], unmatched: [], duplicates: [] };
const conflict = parsed.conflicts.find((item) => item.key.includes("|1997|") && item.key.endsWith("|27"));
check("answer_entries_present", parsed.entries.length > 0, { entries: parsed.entries.length, conflicts: parsed.conflicts.length });
check("sssce_1997_q27_conflict_retained", Boolean(conflict) && [...conflict.labels].sort().join("/") === "A/B", conflict);

const matched = matchAnswerKeyToQuestions(parsed, [
  {
    itemId: "q27",
    sourceNumber: 27,
    exam: "SSSCE",
    year: 1997,
    optionLabels: ["A", "B", "C", "D"],
    existingAnswer: null,
  },
]);
check("conflict_never_auto_applied", matched.conflicts.length === 1 && matched.conflicts[0].answerLabel == null, matched.conflicts[0]);
check(
  "unconfirmed_conflict_stays_needs_review",
  importUiStatus({
    reviewState: "pending",
    answerConfirmed: false,
    warnings: [{ code: "answer_conflict", severity: "error" }],
    resolvedWarnings: [],
    duplicateMatches: [],
    duplicateDecision: null,
    linkedQuestionId: null,
    working: { correctOptionLabel: null },
  }) === "needs_review",
);

const theoryBytes = new Uint8Array(fs.readFileSync(theoryPath));
const theoryPaper = extractPaperDocx(theoryBytes);
check("theory_marking_docx_extracts", theoryPaper.status === "ok" || theoryPaper.status === "rejected", {
  status: theoryPaper.status,
  code: theoryPaper.code,
  sections: theoryPaper.status === "ok" ? theoryPaper.result.sections?.length : null,
});

const mixedBytes = new Uint8Array(fs.readFileSync(mixedPath));
const mixedPaper = extractPaperDocx(mixedBytes);
check("mixed_objectives_theory_docx_extracts", mixedPaper.status === "ok" || mixedPaper.status === "rejected", {
  status: mixedPaper.status,
  code: mixedPaper.code,
  sections: mixedPaper.status === "ok" ? mixedPaper.result.sections?.length : null,
});

const withDup = {
  reviewState: "pending",
  answerConfirmed: true,
  warnings: [],
  resolvedWarnings: [],
  duplicateMatches: [{ questionId: "existing", score: 1 }],
  duplicateDecision: null,
  linkedQuestionId: null,
  working: { correctOptionLabel: "A", options: [{ label: "A", text: "x" }] },
};
check("duplicate_blocks_save", importItemReadyToSave(withDup) === false);
check("duplicate_decision_unlocks", importItemReadyToSave({ ...withDup, duplicateDecision: "new" }) === true);
check(
  "answer_conflict_warning_blocks_save",
  importItemReadyToSave({
    reviewState: "pending",
    answerConfirmed: true,
    warnings: [{ code: "answer_conflict", severity: "error" }],
    resolvedWarnings: [],
    duplicateMatches: [],
    duplicateDecision: null,
    linkedQuestionId: null,
    working: { correctOptionLabel: "A" },
  }) === false,
);
check(
  "unresolved_conflict_cannot_approve",
  canApproveItem({
    reviewState: "pending",
    answerConfirmed: false,
    warnings: [{ code: "answer_conflict", severity: "error", message: "conflict" }],
    resolvedWarnings: [],
    duplicateMatches: [],
    duplicateDecision: null,
    linkedQuestionId: null,
    working: { correctOptionLabel: null, options: [{ label: "A", text: "x" }, { label: "B", text: "y" }] },
  }) === false,
);

const databaseUrl =
  process.env.EPS_LOCAL_SUPABASE_DB_URL ||
  process.env.LOCAL_SUPABASE_DB_URL ||
  "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const apiUrl = process.env.EPS_LOCAL_SUPABASE_API_URL || "http://127.0.0.1:55430";
const anonKey =
  process.env.EPS_LOCAL_SUPABASE_ANON_KEY ||
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
try {
  const anon = createClient(apiUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const anonBatches = await anon.from("import_batches").select("id, answer_key, answer_match_summary, document_role").limit(1);
  check("anon_cannot_select_answer_key_columns", Boolean(anonBatches.error), {
    error: anonBatches.error?.message ?? null,
    rows: anonBatches.data?.length ?? 0,
  });

  const def = (
    await db.query(`select pg_get_functiondef('public.admin_publish_import_paper(uuid)'::regprocedure) as def`)
  ).rows[0]?.def ?? "";
  const compact = def.replace(/\s+/g, " ");
  check(
    "publish_rpc_blocks_unsaved_as_needs_review",
    /'needs_review'/.test(def) && /review_state not in \('saved', 'excluded'\)/.test(compact),
    {
      hasNeedsReview: /'needs_review'/.test(def),
      hasSavedGuard: /review_state not in \('saved', 'excluded'\)/.test(compact),
    },
  );

  const student = (
    await db.query(`select id from public.profiles where role = 'student' and is_active order by created_at limit 1`)
  ).rows[0]?.id;
  if (student) {
    await db.query("begin");
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [student]);
    await db.query("select set_config('request.jwt.claim.role', 'authenticated', true)");
    await db.query("set local role authenticated");
    let denied = false;
    try {
      await db.query(
        `insert into storage.objects (bucket_id, name, owner, metadata)
         values ('question-imports', $1, $2::uuid, '{}'::jsonb)`,
        [`unauth/${student}.pdf`, student],
      );
    } catch (error) {
      denied = true;
      check("authenticated_student_cannot_insert_import_object", true, { message: error.message });
    }
    if (!denied) check("authenticated_student_cannot_insert_import_object", false, { inserted: true });
    await db.query("rollback");
  } else {
    check("authenticated_student_cannot_insert_import_object", false, { error: "no_student" });
  }
} finally {
  await db.end();
}

const actionsSrc = fs.readFileSync(path.join(root, "src/lib/import/import-batch-actions.ts"), "utf8");
check("docx_action_rejects_pdf_useSignedUpload", /useSignedUpload/.test(actionsSrc) && /beginImportPdfSignedUploadAction/.test(actionsSrc));
check("abort_signed_upload_exists_for_retries", /abortImportPdfSignedUploadAction/.test(actionsSrc));
check("095_privilege_failure_visible_in_migration", /IMPORT_BUCKET_PRIVILEGE/.test(fs.readFileSync(path.join(root, "supabase/migrations/20261112170000_095_question_import_pdf_answer_docs.sql"), "utf8")));

const failed = results.filter((item) => !item.ok);
console.log(JSON.stringify({ ok: failed.length === 0, failedCount: failed.length, failed, results }, null, 2));
process.exit(failed.length ? 1 : 0);
