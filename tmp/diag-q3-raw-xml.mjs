import fs from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";

const root = process.cwd();
const { readZip } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/zip.ts")).href);
const { parseXml, isElement } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/xml.ts")).href);

const zip = readZip(new Uint8Array(fs.readFileSync("tmp/2025_WASSCE_OBJECTIVES.docx")));
console.log("parts", zip.names);
const doc = zip.text("word/document.xml");
fs.writeFileSync("tmp/diag-q3-document.xml", doc);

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
console.log("paragraph count", paras.length);

function dump(el, depth = 0, lines = []) {
  const pad = "  ".repeat(depth);
  const attrs = Object.entries(el.attrs || {})
    .map(([k, v]) => `${k}="${String(v).slice(0, 80)}"`)
    .join(" ");
  const text = el.children.filter((c) => typeof c === "string").join("");
  lines.push(`${pad}<${el.name}${attrs ? " " + attrs : ""}>${text ? JSON.stringify(text) : ""}`);
  for (const c of el.children) if (isElement(c)) dump(c, depth + 1, lines);
  return lines;
}

function allNames(el, set = new Set()) {
  set.add(el.name);
  for (const c of el.children) if (isElement(c)) allNames(c, set);
  return set;
}

for (const index of [19, 23, 26]) {
  const el = paras[index];
  const lines = dump(el);
  fs.writeFileSync(`tmp/diag-q3-p${index}.xml.txt`, lines.join("\n"));
  console.log("\n=== para", index, "names", [...allNames(el)].sort().join(", "));
  console.log(lines.slice(0, 80).join("\n"));
}

// Find any drawing-like nodes in whole document with surrounding paragraph index
const hits = [];
paras.forEach((p, index) => {
  const names = allNames(p);
  const interesting = [...names].filter((n) =>
    /drawing|pict|object|txbx|blip|shape|group|wgp|wsp|imagedata|AlternateContent|mc:|v:|wps:|wpg:|pic:/i.test(n),
  );
  if (interesting.length) hits.push({ index, interesting, textPreview: dump(p).find((l) => l.includes("w:t")) });
});
fs.writeFileSync("tmp/diag-q3-drawing-hits.json", JSON.stringify(hits, null, 2));
console.log("\nhits", JSON.stringify(hits, null, 2));
