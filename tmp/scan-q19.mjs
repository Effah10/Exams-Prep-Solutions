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
for (const b of blocks) {
  if (b.index < 140 || b.index > 165) continue;
  console.log(b.index, b.kind, JSON.stringify(b.text.slice(0, 100)), "unsup", b.unsupported.map((u) => u.kind).join(",") || "-");
}
