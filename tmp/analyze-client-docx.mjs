import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const { extractPaperDocx } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/index.ts")).href);

const sciQ = JSON.parse(fs.readFileSync("tmp/inspect-sciQ-blocks.json", "utf8"));
const sciA = JSON.parse(fs.readFileSync("tmp/inspect-sciA-blocks.json", "utf8"));
const eng = JSON.parse(fs.readFileSync("tmp/inspect-eng-blocks.json", "utf8"));

console.log("=== sciQ tail (from idx 215 to end) ===");
for (let i = 215; i < sciQ.length; i++) {
  const b = sciQ[i];
  console.log(i, b.type === "table" ? "[TABLE]" : b.text.slice(0, 110), b.list ? `list:${b.list.numId}:${b.list.format}` : "");
}

console.log("\n=== sciA headings / numbered items ===");
let decCount = 0;
for (let i = 0; i < sciA.length; i++) {
  const b = sciA[i];
  if (b.type === "table") {
    console.log(i, "[TABLE]");
    continue;
  }
  const isDec = b.list?.format === "decimal";
  if (isDec) decCount++;
  if (isDec || /^(part|section|theory|essay|question|2024|q\d|\d+\.)/i.test(b.text.trim()) || i > 70) {
    if (i < 75 || /^(part|section|theory|essay|question|1\.|2\.|3\.|4\.|5\.|6\.|a\)|\(a\))/i.test(b.text.trim()) || isDec) {
      console.log(i, isDec ? `[#${decCount}]` : "    ", b.text.slice(0, 110));
    }
  }
}

console.log("\n=== eng structural headings (sections, passages, parts, comprehension, summary, Q50..Q100) ===");
for (let i = 0; i < eng.length; i++) {
  const b = eng[i];
  if (b.type === "table") {
    console.log(i, "[TABLE]");
    continue;
  }
  const t = b.text.trim();
  if (/^(PART|SECTION|PASSAGE|COMPREHENSION|SUMMARY|ESSAY|PAPER|Question\s+(1|50|51|52|53|60|70|80|90|100)\b)/i.test(t) || (i > 700 && t.length > 0)) {
    console.log(i, t.slice(0, 120));
  }
}

const FILES = {
  sciQ: String.raw`c:\Users\Effah\Downloads\EXAMS PREP QUESTIONS\Integrated Science\WASSCE 2024\2024 june questions.docx`,
  eng: String.raw`c:\Users\Effah\Downloads\EXAMS PREP QUESTIONS\ENGLISH LANGUAGE\1993 ENGLISH LANGUAGE new.docx`,
};
for (const [k, f] of Object.entries(FILES)) {
  const res = extractPaperDocx(new Uint8Array(fs.readFileSync(f)));
  console.log(`\n=== extractPaperDocx(${k}) ===`);
  if (res.status === "ok") {
    console.log("keys:", Object.keys(res.result));
    console.log("sections:", res.result.sections.map((s) => ({ kind: s.kind, title: s.title, count: s.questions?.length ?? s.items?.length ?? 0 })));
  } else {
    console.log(res);
  }
}
