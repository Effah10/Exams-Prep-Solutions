/** Local extract + DB baseline for COMPLETE 2025 Economics. */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const databaseUrl = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const batchId = "0d375f82-dafa-4e5f-ada0-e0dbb6a66e06";
const docxPath = path.join(root, "tmp", "COMPLETE-2025.docx");

const { extractPaperDocx } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/index.ts")).href);
const bytes = new Uint8Array(fs.readFileSync(docxPath));
const paper = extractPaperDocx(bytes);
if (paper.status !== "ok") {
  console.error(JSON.stringify(paper, null, 2));
  process.exit(1);
}

const theory = paper.sections?.find?.((s) => s.kind === "theory")
  ?? paper.theory
  ?? null;
const objective = paper.sections?.find?.((s) => s.kind === "objective");

const report = {
  format: paper.format ?? paper.documentKind ?? null,
  summary: paper.summary,
  sectionKinds: (paper.sections ?? []).map((s) => ({
    kind: s.kind,
    questions: s.extraction?.questions?.length ?? s.questions?.length ?? null,
  })),
  objectiveCount: paper.summary?.objectiveQuestions ?? objective?.extraction?.questions?.length ?? null,
  theoryCount: paper.summary?.theoryQuestions ?? null,
};

const theoryQs = [];
for (const section of paper.sections ?? []) {
  if (section.kind !== "theory") continue;
  const questions = section.extraction?.questions ?? [];
  for (const q of questions) {
    theoryQs.push({
      n: q.sourceNumber,
      parts: (q.parts ?? []).map((p) => p.label),
      hasAnswer: Boolean(q.suggestedAnswer || (q.parts ?? []).some((p) => p.suggestedAnswer)),
      assets: (q.assets ?? []).map((a) => ({ paragraph: a.paragraph, role: a.role })),
      unsupported: (q.unsupported ?? []).length,
      warnings: (q.warnings ?? []).map((w) => w.code),
      promptPreview: String(q.prompt ?? q.questionText ?? "").slice(0, 80),
    });
  }
}
report.theoryQuestions = theoryQs;

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
const batch = await db.query(
  `select id::text, status, source_filename,
          (select count(*)::int from import_batch_items i where i.batch_id=b.id and i.item_kind='objective') as obj,
          (select count(*)::int from import_batch_items i where i.batch_id=b.id and i.item_kind='theory') as theory,
          (select count(*)::int from import_batch_sections s where s.batch_id=b.id) as sections
   from import_batches b where id=$1`,
  [batchId],
);
const paperMembers = await db.query(
  `select ep.id::text as paper_id, ep.title, ep.paper_type,
          count(*)::int as members,
          count(*) filter (where q.question_type='objective')::int as obj,
          count(*) filter (where q.question_type='theory')::int as theory
   from import_batches b
   left join import_batch_sections s on s.batch_id=b.id
   left join exam_papers ep on ep.id = coalesce(s.exam_paper_id, b.exam_paper_id)
   left join exam_paper_questions epq on epq.paper_id=ep.id
   left join questions q on q.id=epq.question_id
   where b.id=$1
   group by ep.id, ep.title, ep.paper_type`,
  [batchId],
);
const q32 = await db.query(
  `select i.source_number, q.status,
          (q.question_text ~ 'eps-asset:') as q_asset,
          (coalesce(q.explanation,'') ~ 'eps-asset:') as e_asset
   from import_batch_items i
   join questions q on q.id=i.saved_question_id
   where i.batch_id=$1 and i.source_number in (19,31,32)
   order by i.source_number`,
  [batchId],
);
report.db = { batch: batch.rows[0] ?? null, papers: paperMembers.rows, special: q32.rows };
await db.end();

fs.writeFileSync(path.join(root, "tmp", "baseline-complete-2025.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
