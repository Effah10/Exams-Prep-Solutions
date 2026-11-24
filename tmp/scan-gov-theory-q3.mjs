import { readFileSync } from "fs";
import { extractPaperDocx } from "../src/lib/import/docx/index.ts";
import { readZip } from "../src/lib/import/docx/zip.ts";
import { readBlocks } from "../src/lib/import/docx/wordml.ts";

const buf = readFileSync("tmp/Government-1993-local.docx");
const zip = readZip(buf);
const document = zip.text("word/document.xml");
const blocks = readBlocks({
  document,
  styles: zip.text("word/styles.xml"),
  numbering: zip.text("word/numbering.xml"),
});

const paper = extractPaperDocx(buf);
if (paper.status !== "ok") throw new Error("bad");
const thy = paper.result.sections.find((s) => s.kind === "theory");

for (const num of [1, 3, 4]) {
  const q = thy.extraction.questions.find((row) => row.sourceNumber === num);
  console.log(`\n==== Q${num} ====`);
  console.log("prompt:", JSON.stringify(q.prompt));
  console.log("promptParas:", q.promptParagraphs);
  console.log("source:", q.source);
  console.log("sug heading:", q.suggestedAnswer?.heading?.text?.slice(0, 100) ?? null);
  console.log("sug blocks:", (q.suggestedAnswer?.blocks || []).length);
  for (const b of blocks) {
    if (b.index < q.source.startParagraph || b.index > Math.min(q.source.startParagraph + 8, q.source.endParagraph)) continue;
    const t = (b.text || "").replace(/\s+/g, " ").trim();
    if (!t && b.kind !== "table") continue;
    console.log(
      `  [${b.index}] kind=${b.kind} list=${b.list ? `${b.list.numFmt}@${b.list.label}` : "-"} bold=${b.kind === "paragraph" ? b.runs?.some((r) => r.bold) : false}`,
      JSON.stringify(t.slice(0, 120)),
    );
  }
}
