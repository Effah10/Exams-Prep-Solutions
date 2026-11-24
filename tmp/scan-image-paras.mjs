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
const imageParas = blocks.filter((b) => b.unsupported.some((u) => u.kind === "image" || u.kind === "text_box"));
console.log("image-bearing paragraphs", imageParas.length);
for (const b of imageParas) {
  console.log(b.index, JSON.stringify(b.text.slice(0, 80)), b.unsupported.map((u) => u.kind).join(","));
}
console.log("media files", zip.names.filter((n) => n.startsWith("word/media/")).length);
