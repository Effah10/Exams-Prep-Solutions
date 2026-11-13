/**
 * Stage 2 diagnosis: Science answer path + COMPLETE 2025.docx section classification.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");

const { extractDocx } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/extract.ts")).href);

const sciencePath =
  "C:\\Users\\Effah\\Downloads\\EXAMS PREP QUESTIONS\\Integrated Science\\WASSCE 2025\\2025 WASSCE OBJECTIVES.docx";
const completePath = "C:\\Users\\Effah\\Downloads\\EXAMS PREP QUESTIONS\\ECONOMICS\\COMPLETE 2025.docx";

function summarizeQuestion(q, index) {
  return {
    index: index + 1,
    sourceNumber: q.sourceNumber ?? null,
    options: q.options?.length ?? 0,
    answerStatus: q.answer?.status ?? null,
    answerLabel: q.answer?.label ?? null,
    explanationChars: (q.explanation ?? "").length,
    warnings: (q.warnings ?? []).map((w) => w.code),
    unsupported: (q.unsupported ?? []).map((u) => u.kind),
    preview: String(q.questionText ?? "").slice(0, 100),
  };
}

const report = { scienceFresh: null, completeFresh: null, localBatch: null, rootCause: null };

if (fs.existsSync(sciencePath)) {
  const bytes = fs.readFileSync(sciencePath);
  const result = await extractDocx(new Uint8Array(bytes));
  const qs = result.questions ?? [];
  report.scienceFresh = {
    ok: result.ok !== false,
    total: qs.length,
    q1: summarizeQuestion(qs[0], 0),
    q2: summarizeQuestion(qs[1], 1),
    missingAnswers: qs.filter((q) => q.answer?.status !== "candidate").length,
    withUnsupported: qs.filter((q) => (q.unsupported ?? []).length > 0).map((q) => q.sourceNumber ?? q.sequence),
  };
}

if (fs.existsSync(completePath)) {
  const bytes = fs.readFileSync(completePath);
  const result = await extractDocx(new Uint8Array(bytes));
  const qs = result.questions ?? [];
  const sections = result.sections ?? null;
  const theoryLike = qs.filter((q) =>
    /explain|discuss|describe|outline|state\s+(two|three|four|five)|give\s+(two|three)/i.test(q.questionText ?? ""),
  );
  const objectiveLike = qs.filter((q) => (q.options?.length ?? 0) >= 2);
  const optionLooksLikeTheory = qs.flatMap((q, i) =>
    (q.options ?? [])
      .filter((o) => /explain|discuss|describe|outline/i.test(o.text ?? ""))
      .map((o) => ({ q: q.sourceNumber ?? i + 1, label: o.label, text: String(o.text).slice(0, 80) })),
  );
  report.completeFresh = {
    totalQuestions: qs.length,
    sections: sections
      ? sections.map((s) => ({
          kind: s.kind ?? s.sectionKind ?? null,
          count: (s.questions ?? []).length,
          title: s.title ?? null,
        }))
      : null,
    documentWarnings: (result.documentWarnings ?? []).map((w) => w.code),
    paperSuggestions: result.paperSuggestions ?? null,
    objectiveLike: objectiveLike.length,
    theoryPromptLike: theoryLike.length,
    theoryPromptsAsOptions: optionLooksLikeTheory.slice(0, 20),
    sample: qs.slice(0, 5).map(summarizeQuestion),
    midSample: qs.slice(40, 55).map(summarizeQuestion),
  };
}

const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const local = await db.query(
  `select i.source_number,
          i.answer_confirmed,
          i.review_state,
          i.extracted->'answer'->>'status' as extracted_status,
          i.extracted->'answer'->>'label' as extracted_label,
          i.working->>'correctOptionLabel' as working_label,
          i.answer_candidate->>'label' as candidate_label,
          jsonb_array_length(coalesce(i.extracted->'options','[]'::jsonb)) as extracted_opts,
          jsonb_array_length(coalesce(i.working->'options','[]'::jsonb)) as working_opts,
          left(coalesce(i.working->>'explanation',''), 60) as explanation
   from import_batch_items i
   where i.batch_id = 'cd3a7254-aaed-49ef-a7a5-a6921fe1e40d'
     and i.source_number in (1,2)
   order by i.source_number`,
);
report.localBatch = {
  id: "cd3a7254-aaed-49ef-a7a5-a6921fe1e40d",
  note: "Local Science batch after extraction fix + reparse/save",
  q1q2: local.rows,
};

report.rootCause = {
  hostedBatchId: "09b2c21f-b361-4ab4-bd2b-660e8c16b7cc",
  diagnosis:
    "Hosted batch was extracted before the answer-block vs options fix. Fresh extraction of 2025 WASSCE OBJECTIVES.docx yields Q1=B and Q2=C with four options each. Existing batches keep stale extracted/working until reparse apply updates untouched working copies. UI 'No extracted answer' reflects stored extracted.answer, not live parser output.",
  recovery:
    "Use Reparse from source on the existing batch: preview shows updateWorking for untouched items; staff edits are kept. After apply, Confirm extracted answers / Confirm and save selected. Do not retype answers already in source. Distinguishes Extracted answer (from extracted) vs Selected answer (working.correctOptionLabel).",
};

await db.end();
const out = path.join(root, "tmp/redesign-screenshots/stage2-diagnosis.json");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
