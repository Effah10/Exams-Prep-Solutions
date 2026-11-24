import { readFileSync } from "fs";
import { readZip } from "../src/lib/import/docx/zip.ts";
import { readBlocks } from "../src/lib/import/docx/wordml.ts";

const buf = readFileSync("tmp/COMPLETE-2025-local.docx");
const zip = readZip(buf);
const blocks = readBlocks({
  document: zip.text("word/document.xml"),
  styles: zip.text("word/styles.xml"),
  numbering: zip.text("word/numbering.xml"),
});
for (const idx of [158, 159, 160, 161, 162, 255, 256, 257, 258, 259, 260, 261, 262, 263]) {
  const b = blocks.find((x) => x.index === idx);
  if (!b) {
    console.log(idx, "missing");
    continue;
  }
  console.log(idx, b.kind, JSON.stringify(b.text.slice(0, 120)), "unsup", b.unsupported.map((u) => u.kind).join(",") || "-");
}
