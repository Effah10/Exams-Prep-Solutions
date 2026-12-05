import fs from "node:fs";
import { readZip } from "../src/lib/import/docx/zip.ts";
import { parseXml, isElement } from "../src/lib/import/docx/xml.ts";
import { readBlocks } from "../src/lib/import/docx/wordml.ts";

const zip = readZip(new Uint8Array(fs.readFileSync("./tmp/2025_WASSCE_OBJECTIVES.docx")));
const document = zip.text("word/document.xml");
const blocks = readBlocks({
  document,
  styles: zip.text("word/styles.xml"),
  numbering: zip.text("word/numbering.xml"),
});
const p75 = blocks.find((b) => b.index === 75) || blocks[75];
const summary = {
  index: p75?.index,
  text: p75?.text,
  unsupported: p75?.unsupported,
  runs: p75?.runs?.map((r) => r.text),
};
fs.writeFileSync("./tmp/diag-p75.json", JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));

const root = parseXml(document);
const paras = [];
const walk = (el) => {
  if (el.name === "w:p") {
    paras.push(el);
    return;
  }
  for (const c of el.children) if (isElement(c)) walk(c);
};
walk(root);
const target = paras[75];
const maths = [];
const walkMath = (el, depth = 0) => {
  if (el.name === "m:oMath" || el.name === "m:f" || el.name === "m:t") {
    const text = el.children.filter((c) => typeof c === "string").join("");
    maths.push({ name: el.name, depth, text: text || undefined });
  }
  for (const c of el.children) if (isElement(c)) walkMath(c, depth + 1);
};
if (target) walkMath(target);
fs.writeFileSync("./tmp/diag-p75-math.json", JSON.stringify(maths, null, 2));
console.log("math nodes", JSON.stringify(maths, null, 2));
