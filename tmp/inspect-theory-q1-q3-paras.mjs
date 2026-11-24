import { readFileSync, writeFileSync } from "fs";
import { extractPaperDocx, recoverDocxAssets } from "../src/lib/import/docx/index.ts";

const buf = readFileSync("tmp/COMPLETE-2025-local.docx");
const out = extractPaperDocx(buf);
if (out.status !== "ok") throw new Error(JSON.stringify(out));
const theory = out.result.sections.find((s) => s.kind === "theory");
if (theory?.kind !== "theory") throw new Error("no theory");

const recovered = recoverDocxAssets(buf);
const media = recovered.status === "ok" ? recovered.assets : [];

const report = {
  mediaSample: media.slice(0, 5).map((a) => ({ key: a.key, path: a.path, mime: a.mime, paragraph: a.paragraph })),
  questions: theory.extraction.questions
    .filter((x) => [1, 2, 3].includes(x.sourceNumber ?? -1))
    .map((q) => ({
      n: q.sourceNumber,
      prompt: q.prompt,
      parts: q.parts.map((p) => ({
        label: p.label,
        prompt: p.prompt?.slice(0, 160),
        unsupported: (p.unsupported || []).map((u) => ({ kind: u.kind, detail: String(u.detail || u.message || "").slice(0, 120) })),
      })),
      warnings: q.warnings,
      unsupported: (q.unsupported || []).map((u) => ({
        kind: u.kind,
        paragraph: u.paragraph,
        detail: String(u.detail || u.message || u.path || "").slice(0, 160),
      })),
      suggestedHeading: q.suggestedAnswer?.heading?.text?.slice(0, 100) ?? null,
      answerBlocks: (q.suggestedAnswer?.blocks || []).slice(0, 3).map((b) => b.text?.slice(0, 100)),
    })),
};

writeFileSync("tmp/theory-q1-q3-inspect.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
