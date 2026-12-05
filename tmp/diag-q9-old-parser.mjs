/**
 * Replays paragraph 75 through the pre-644443e unknown-content walk to show
 * why Resume of an old Science batch can still flag Word fractions.
 */
import fs from "node:fs";
import { readZip } from "../src/lib/import/docx/zip.ts";
import { parseXml, isElement } from "../src/lib/import/docx/xml.ts";
import { readBlocks } from "../src/lib/import/docx/wordml.ts";

const zip = readZip(new Uint8Array(fs.readFileSync("./tmp/2025_WASSCE_OBJECTIVES.docx")));
const blocks = readBlocks({
  document: zip.text("word/document.xml"),
  styles: zip.text("word/styles.xml"),
  numbering: zip.text("word/numbering.xml"),
});
const p75 = blocks.find((b) => b.index === 75);

// Current parser result (post 644443e / 5190153)
const current = {
  text: p75.text,
  unsupported: p75.unsupported,
  runs: p75.runs.map((r) => r.text),
};

// Reconstruct OMML nodes from document and apply the OLD hasUnknownContent walk
const root = parseXml(zip.text("word/document.xml"));
const paras = [];
const collectP = (el) => {
  if (el.name === "w:p") {
    paras.push(el);
    return;
  }
  for (const c of el.children) if (isElement(c)) collectP(c);
};
collectP(root);

function findMath(el, out = []) {
  if (el.name === "m:oMath" || el.name === "m:oMathPara") out.push(el);
  for (const c of el.children) if (isElement(c)) findMath(c, out);
  return out;
}

const oldSupported = new Set([
  "m:oMath",
  "m:oMathPara",
  "m:e",
  "m:num",
  "m:den",
  "m:sup",
  "m:sub",
  "m:r",
  "m:t",
  "m:f",
  "m:sSup",
  "m:sSub",
  "m:sSubSup",
  "m:rPr",
  "m:fPr",
  "m:ctrlPr",
]);

function oldHasUnknown(node) {
  const walk = (el) =>
    el.children.some(
      (part) =>
        isElement(part) && ((!oldSupported.has(part.name) && !part.name.endsWith("Pr")) || walk(part)),
    );
  return walk(node);
}

function newHasUnknown(node) {
  const walk = (el) =>
    el.children.some(
      (part) => isElement(part) && !part.name.endsWith("Pr") && (!oldSupported.has(part.name) || walk(part)),
    );
  return walk(node);
}

// Find the paragraph whose text matches the Q9 calculation
const calcPara = blocks.find((b) => /14\.6g/.test(b.text) && /\(m\)\/\(M\)/.test(b.text));
const calcIndex = calcPara?.index;
const mathNodes = calcIndex != null ? findMath(paras[calcIndex] || paras.find((_, i) => i === calcIndex) || { children: [] }) : [];

// Prefer locating by scanning all paragraphs for m:f
let found = [];
for (let i = 0; i < paras.length; i++) {
  const maths = findMath(paras[i]);
  if (!maths.length) continue;
  const texts = [];
  const grabT = (el) => {
    if (el.name === "m:t") texts.push(el.children.filter((c) => typeof c === "string").join(""));
    for (const c of el.children) if (isElement(c)) grabT(c);
  };
  for (const m of maths) grabT(m);
  if (texts.some((t) => /14\.6|36\.5|mol/.test(t)) || texts.some((t) => t === "m" || t === "M")) {
    found.push({
      paragraphIndex: i,
      mathCount: maths.length,
      texts,
      oldUnknown: maths.map(oldHasUnknown),
      newUnknown: maths.map(newHasUnknown),
    });
  }
}

const out = {
  cause:
    "Old Science import batches store pre-644443e extraction. Resume reloads that working JSON, so Word fractions stay unsupported. A fresh/separate import re-parses with current OMML support.",
  commits: ["5190153 Preserve Word equations and shared diagram ranges", "644443e Fix launch translations and real Word fraction import", "2d9302b Allow separate imports without replacing the original batch"],
  extractorVersionStill: "docx-1 (unchanged — revision is not stored per batch beyond extractor_version)",
  currentBlock75: current,
  ommlScan: found,
};
fs.writeFileSync("./tmp/diag-q9-old-parser.json", JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
