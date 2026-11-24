import fs from "node:fs";
import { readZip } from "../src/lib/import/docx/zip.ts";
import { readBlocks } from "../src/lib/import/docx/wordml.ts";

const bytes = fs.readFileSync("./tmp/COMPLETE-2025-local.docx");
const zip = readZip(bytes);
const blocks = readBlocks({
  document: zip.text("word/document.xml") ?? "",
  styles: zip.text("word/styles.xml"),
  numbering: zip.text("word/numbering.xml"),
});

const start = blocks.findIndex((b) => b.kind === "paragraph" && /2025\s+THEORY|^THEORY$/i.test(b.text.trim()));
console.log("theoryStart", start, start >= 0 ? blocks[start].text.slice(0, 80) : null);
const slice = blocks.slice(Math.max(0, start), Math.min(blocks.length, start + 280));
const rows = [];
for (const b of slice) {
  if (b.kind !== "paragraph") {
    rows.push({ index: b.index, kind: b.kind, text: `[${b.kind}]` });
    continue;
  }
  const text = b.text.replace(/\s+/g, " ").trim();
  if (!text) continue;
  rows.push({
    index: b.index,
    list: b.list ? `${b.list.format}@L${b.list.level}=${b.list.value}:${b.list.label}` : null,
    text: text.slice(0, 180),
  });
}
fs.writeFileSync("./tmp/theory-blocks-scan.json", JSON.stringify(rows, null, 2));
for (const row of rows) {
  if (!("text" in row) || row.kind) continue;
  if (
    /^(THEORY\s+)?QUESTION\s+\d+/i.test(row.text) ||
    /^\d+[.)]\s+/.test(row.text) ||
    /^SECTION\s+/i.test(row.text) ||
    /SUGGESTED SOLUTION/i.test(row.text) ||
    row.list
  ) {
    console.log(row.index, row.list || "-", row.text);
  }
}
console.log("TOTAL_ROWS", rows.length);
