import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { extractPaperDocx } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/index.ts")).href);
const { readZip } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/zip.ts")).href);
const { readBlocks } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/wordml.ts")).href);
const { attachMediaTargets } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/media.ts")).href);

const buf = new Uint8Array(fs.readFileSync(path.join(root, "tmp/WASSCE-2020-History.docx")));
const zip = readZip(buf);
const document = zip.text("word/document.xml");
const blocks = readBlocks({ document, styles: zip.text("word/styles.xml"), numbering: zip.text("word/numbering.xml") });
attachMediaTargets(blocks, zip.text("word/_rels/document.xml.rels"));

const paper = extractPaperDocx(buf);
const theory = paper.result.sections.find((s) => s.kind === "theory");
const obj = paper.result.sections.find((s) => s.kind === "objective");

console.log(
  JSON.stringify(
    {
      format: paper.result.format,
      objectiveCount: obj?.extraction.questions.length,
      theoryCount: theory?.extraction.questions.length,
      theoryNums: theory?.extraction.questions.map((q) => q.sourceNumber),
      theoryRanges: theory?.extraction.questions.map((q) => ({
        n: q.sourceNumber,
        start: q.source.startParagraph,
        end: q.source.endParagraph,
        prompt: (q.prompt || "").slice(0, 100),
        parts: q.parts.map((p) => p.label + ":" + (p.prompt || "").slice(0, 40)),
      })),
    },
    null,
    2,
  ),
);

const lines = [];
for (const b of blocks) {
  if (b.kind !== "paragraph") continue;
  const t = b.text.replace(/\s+/g, " ").trim();
  if (!t) continue;
  const list = b.list ? `${b.list.label}/${b.list.format}/v${b.list.value}/L${b.list.level}` : "";
  if (
    /SECTION|ESSAY|THEORY|OBJECTIVE|PAPER|SUGGESTED|SOLUTION|^\s*(?:Q(?:uestion)?\s*)?\d{1,3}[.)]\s|^\s*\([a-z]\)|^QUESTION/i.test(t) ||
    t.length < 100 ||
    b.list
  ) {
    lines.push(`${String(b.index).padStart(4)} [${list.padEnd(18)}] ${t.slice(0, 160)}`);
  }
}
fs.writeFileSync(path.join(root, "tmp/history-paras.txt"), lines.join("\n"));
console.log("wrote", lines.length, "lines");
