import fs from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";

const root = process.cwd();
const { extractDocx, recoverDocxAssets } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/index.ts")).href);
const { readZip } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/zip.ts")).href);
const { parseXml, isElement } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/xml.ts")).href);
const { readBlocks } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/wordml.ts")).href);

const bytes = new Uint8Array(fs.readFileSync("tmp/2025_WASSCE_OBJECTIVES.docx"));
const extraction = extractDocx(bytes);
if (extraction.status !== "ok") {
  console.log(JSON.stringify(extraction, null, 2));
  process.exit(1);
}
const q3 = extraction.result.questions.find((q) => q.sourceNumber === 3);
const q9 = extraction.result.questions.find((q) => q.sourceNumber === 9);
const recovered = recoverDocxAssets(bytes);

const zip = readZip(bytes);
const blocks = readBlocks({
  document: zip.text("word/document.xml"),
  styles: zip.text("word/styles.xml"),
  numbering: zip.text("word/numbering.xml"),
});

const interesting = [18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30].map((index) => {
  const block = blocks.find((b) => b.index === index);
  return {
    index,
    kind: block?.kind,
    text: block?.text,
    unsupported: block?.unsupported,
    mediaRefs: block?.mediaRefs,
    runs: block?.runs?.map((r) => r.text),
  };
});

const rootXml = parseXml(zip.text("word/document.xml"));
const paras = [];
const walkP = (el) => {
  if (el.name === "w:p") {
    paras.push(el);
    return;
  }
  for (const c of el.children) if (isElement(c)) walkP(c);
};
walkP(rootXml);

function summarizeDrawing(el, depth = 0, out = []) {
  const interestingNames = new Set([
    "w:drawing",
    "w:pict",
    "w:object",
    "w:txbxContent",
    "wpg:wgp",
    "wps:wsp",
    "a:blip",
    "v:shape",
    "v:group",
    "v:imagedata",
    "pic:pic",
    "wp:inline",
    "wp:anchor",
    "m:oMath",
    "m:f",
    "w:t",
  ]);
  if (interestingNames.has(el.name) || el.name.includes("blip") || el.name.includes("group")) {
    const text = el.children.filter((c) => typeof c === "string").join("").trim();
    const attrs = {};
    for (const [k, v] of Object.entries(el.attrs || {})) {
      if (/embed|link|id|descr|name|style/i.test(k)) attrs[k] = v;
    }
    out.push({ depth, name: el.name, text: text || undefined, attrs: Object.keys(attrs).length ? attrs : undefined });
  }
  for (const c of el.children) if (isElement(c)) summarizeDrawing(c, depth + 1, out);
  return out;
}

const paraTrees = [19, 23, 26].map((index) => ({
  index,
  tree: paras[index] ? summarizeDrawing(paras[index]) : null,
}));

const out = {
  q3: q3
    ? {
        sourceNumber: q3.sourceNumber,
        reviewStatus: q3.reviewStatus,
        questionText: q3.questionText,
        explanation: q3.explanation,
        options: q3.options?.map((o) => ({ label: o.label, text: o.text, paragraph: o.paragraph })),
        unsupported: q3.unsupported,
        warnings: q3.warnings,
        assets: q3.assets,
        paragraphIndexes: q3.paragraphIndexes,
      }
    : null,
  q9: q9
    ? {
        explanation: q9.explanation,
        unsupported: q9.unsupported,
        options: q9.options?.map((o) => o.text),
      }
    : null,
  interestingBlocks: interesting,
  mediaFiles: zip.names.filter((n) => n.startsWith("word/media/")),
  recoveredAssets:
    recovered.status === "ok"
      ? recovered.assets.map((a) => ({
          embedId: a.embedId,
          path: a.path,
          bytes: a.bytes?.byteLength,
          mime: a.mime,
          paragraph: a.paragraph,
          role: a.role,
        }))
      : recovered,
  paraTrees,
  rels: zip.text("word/_rels/document.xml.rels"),
};
fs.writeFileSync("tmp/diag-q3-circuit.json", JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
