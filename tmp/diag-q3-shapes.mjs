import fs from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";

const root = process.cwd();
const { readZip } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/zip.ts")).href);
const { parseXml, isElement } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/xml.ts")).href);
const { readBlocks } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/wordml.ts")).href);

const zip = readZip(new Uint8Array(fs.readFileSync("tmp/2025_WASSCE_OBJECTIVES.docx")));
const doc = zip.text("word/document.xml");
const rootEl = parseXml(doc);
const paras = [];
const walk = (el) => {
  if (el.name === "w:p") {
    paras.push(el);
    return;
  }
  for (const c of el.children) if (isElement(c)) walk(c);
};
walk(rootEl);

function dump(el, depth = 0, lines = []) {
  const pad = "  ".repeat(depth);
  const attrs = Object.entries(el.attrs || {})
    .map(([k, v]) => `${k}="${String(v).slice(0, 120)}"`)
    .join(" ");
  const text = el.children.filter((c) => typeof c === "string").join("");
  lines.push(`${pad}<${el.name}${attrs ? " " + attrs : ""}>${text ? JSON.stringify(text) : ""}`);
  for (const c of el.children) if (isElement(c)) dump(c, depth + 1, lines);
  return lines;
}

function collectText(el, out = []) {
  if (el.name === "w:t") out.push(el.children.filter((c) => typeof c === "string").join(""));
  for (const c of el.children) if (isElement(c)) collectText(c, out);
  return out;
}

function findNodes(el, pred, out = []) {
  if (pred(el)) out.push(el);
  for (const c of el.children) if (isElement(c)) findNodes(c, pred, out);
  return out;
}

const blocks = readBlocks({
  document: doc,
  styles: zip.text("word/styles.xml"),
  numbering: zip.text("word/numbering.xml"),
});

for (const index of [17, 18, 19, 21, 22, 23, 24, 25, 26]) {
  const el = paras[index];
  const texts = collectText(el);
  const drawings = findNodes(el, (n) => n.name === "w:drawing" || n.name === "w:pict" || n.name === "mc:AlternateContent");
  const block = blocks.find((b) => b.index === index);
  console.log(
    JSON.stringify(
      {
        index,
        blockUnsupported: block?.unsupported,
        blockText: block?.text,
        texts,
        drawingCount: drawings.length,
      },
      null,
      2,
    ),
  );
  fs.writeFileSync(`tmp/diag-q3-p${index}-full.xml.txt`, dump(el).join("\n"));
}

// Compare how many w:p blocks vs readBlocks paragraphs
console.log(
  "counts",
  JSON.stringify({
    xmlParas: paras.length,
    blocks: blocks.filter((b) => b.kind === "paragraph").length,
    firstUnsupported: blocks.filter((b) => b.unsupported?.length).slice(0, 8).map((b) => ({ index: b.index, unsupported: b.unsupported, text: b.text })),
  }),
);
