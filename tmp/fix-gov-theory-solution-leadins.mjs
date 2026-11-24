/**
 * LOCAL ONLY. Align Government theory solutions to the source DOCX extract.
 * - Removes fabricated import lead-in blocks that are not in the document.
 * - Restores bank Q1/Q6 block order where a section heading was moved to the front.
 * Does not change prompts, parts, rubric, paper membership, or student history.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extractPaperDocx } from "../src/lib/import/docx/index.ts";

const require = createRequire(import.meta.url);
const { Client } = require("pg");

const BATCH_ID = "8f0ab66c-f17a-4819-97b9-f107f1271283";
const DOCX = "tmp/Government 1993.docx";
const DB = process.env.EPS_LOCAL_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:55431/postgres";

function suggestionFromDocx(question) {
  const blocks = question.suggestedAnswer?.blocks ?? [];
  return { blocks: blocks.map((block) => ({ text: String(block.text ?? "") })) };
}

function sameBlocks(a, b) {
  const left = a?.blocks ?? [];
  const right = b?.blocks ?? [];
  if (left.length !== right.length) return false;
  return left.every((block, index) => String(block.text ?? "") === String(right[index]?.text ?? ""));
}

const bytes = readFileSync(DOCX);
const paper = extractPaperDocx(new Uint8Array(bytes));
if (paper.status !== "ok") throw new Error(`extract failed: ${paper.code ?? paper.status}`);
const theory = paper.result.sections.find((section) => section.kind === "theory");
if (!theory || theory.kind !== "theory") throw new Error("theory section missing");
const byNumber = new Map(theory.extraction.questions.map((question) => [question.sourceNumber, question]));

const client = new Client({ connectionString: DB });
await client.connect();
await client.query("begin");
try {
  const attempts = await client.query(
    `select count(*)::int as n
       from public.exam_attempts
      where exam_paper_id = '68eba5c4-44ce-4488-b0f4-3d481d4f44bb'`,
  );
  if (Number(attempts.rows[0]?.n ?? 0) > 0) {
    throw new Error("Refusing to rewrite bank solutions: exam attempts exist on this paper.");
  }

  const items = await client.query(
    `select id, source_number, saved_question_id, working, extracted
       from public.import_batch_items
      where batch_id = $1 and item_kind = 'theory'
      order by source_number`,
    [BATCH_ID],
  );

  await client.query("select public.theory_import_open_write()");
  const report = [];

  for (const row of items.rows) {
    const sourceNumber = Number(row.source_number);
    const docxQuestion = byNumber.get(sourceNumber);
    if (!docxQuestion) throw new Error(`DOCX missing Q${sourceNumber}`);
    const correct = suggestionFromDocx(docxQuestion);
    const working = row.working;
    const extracted = row.extracted;
    const beforeImport = working?.suggestion ?? null;
    const beforeBank = await client.query(
      `select working_content
         from public.theory_suggested_solutions
        where question_id = $1 and stable_key = ''`,
      [row.saved_question_id],
    );
    const bankSuggestion = beforeBank.rows[0]?.working_content ?? null;

    const nextWorking = { ...working, suggestion: correct };
    // Keep extracted immutable; only correct the staff working copy.

    await client.query(
      `update public.import_batch_items
          set working = $2::jsonb,
              updated_at = now()
        where id = $1`,
      [row.id, JSON.stringify(nextWorking)],
    );

    let bankChanged = false;
    if (!sameBlocks(bankSuggestion, correct)) {
      // Working bank content only — extracted_content is immutable.
      await client.query(
        `update public.theory_suggested_solutions
            set working_content = $2::jsonb,
                updated_at = now()
          where question_id = $1 and stable_key = ''`,
        [row.saved_question_id, JSON.stringify(correct)],
      );
      bankChanged = true;
    }

    const afterMatch = await client.query(
      `select
         (public.theory_import_working_reuse_fingerprint($1::jsonb) -> 'solutions')
           = (public.theory_import_bank_reuse_fingerprint($2::uuid) -> 'solutions') as solutions_match,
         (public.theory_import_working_reuse_fingerprint($1::jsonb) -> 'prompt')
           = (public.theory_import_bank_reuse_fingerprint($2::uuid) -> 'prompt') as prompt_match,
         (public.theory_import_working_reuse_fingerprint($1::jsonb) -> 'parts')
           = (public.theory_import_bank_reuse_fingerprint($2::uuid) -> 'parts') as parts_match
      `,
      [JSON.stringify(nextWorking), row.saved_question_id],
    );

    report.push({
      sourceNumber,
      removedImportLeadIn: (beforeImport?.blocks?.length ?? 0) - correct.blocks.length,
      importBlocksBefore: beforeImport?.blocks?.length ?? 0,
      importBlocksAfter: correct.blocks.length,
      bankChanged,
      bankBlocksBefore: bankSuggestion?.blocks?.length ?? 0,
      bankBlocksAfter: correct.blocks.length,
      firstDocx: correct.blocks[0]?.text?.slice(0, 80) ?? "",
      solutionsMatch: afterMatch.rows[0]?.solutions_match === true,
      promptMatch: afterMatch.rows[0]?.prompt_match === true,
      partsMatch: afterMatch.rows[0]?.parts_match === true,
      reviewState: "saved",
    });
  }

  await client.query("commit");
  console.log(JSON.stringify({ ok: true, report }, null, 2));
} catch (error) {
  await client.query("rollback");
  console.error(error);
  process.exit(1);
} finally {
  await client.end();
}
