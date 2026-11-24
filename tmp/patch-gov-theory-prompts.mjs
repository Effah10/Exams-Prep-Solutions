/**
 * Strip answer lead-ins from Government theory working/extracted prompts using the
 * fixed extractor. Preserves approvals, staff rubric edits and saved question links.
 */
import { readFileSync, writeFileSync } from "fs";
import { extractPaperDocx } from "../src/lib/import/docx/index.ts";
import { looksLikeAnswerLeadIn } from "../src/lib/import/docx/theory.ts";

const BATCH = "ca7836a0-3f94-4f56-818a-9c48ad18bb20";
const buf = readFileSync("tmp/Government-1993-local.docx");
const paper = extractPaperDocx(buf);
if (paper.status !== "ok") throw new Error("extract failed");
const theory = paper.result.sections.find((s) => s.kind === "theory");
if (!theory || theory.kind !== "theory") throw new Error("no theory");

function splitPrompt(prompt) {
  const parts = String(prompt || "").split(/\n+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return { prompt: parts[0] || "", leadIn: null };
  const lead = parts.slice(1).find((p) => looksLikeAnswerLeadIn(p));
  if (!lead) return { prompt: parts.join("\n"), leadIn: null };
  const stem = parts.filter((p) => p !== lead).join("\n");
  // Prefer the first question sentence as the stem when the lead-in was mid-list.
  const first = parts[0];
  return { prompt: first, leadIn: lead, rest: stem };
}

const patches = theory.extraction.questions.map((q) => {
  const split = splitPrompt(q.prompt.includes("\n") ? `${q.prompt}` : q.prompt);
  // Prefer freshly extracted clean prompt when available
  const cleanPrompt = q.prompt;
  const leadIn = q.suggestedAnswer?.heading?.text ?? null;
  return {
    sourceNumber: q.sourceNumber,
    cleanPrompt,
    leadIn,
    suggestionBlocks: (q.suggestedAnswer?.blocks || []).map((b) => ({
      kind: b.kind,
      text: b.text,
      paragraph: b.paragraph,
      listLabel: b.listLabel,
      unsupported: b.unsupported || [],
    })),
  };
});

writeFileSync("tmp/gov-theory-prompt-patches.json", JSON.stringify(patches, null, 2));
console.log(JSON.stringify(patches.map((p) => ({ n: p.sourceNumber, prompt: p.cleanPrompt, lead: (p.leadIn || "").slice(0, 60) })), null, 2));
console.log("batch", BATCH);
