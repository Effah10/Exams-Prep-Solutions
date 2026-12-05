import fs from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";

const { readZip } = await import(pathToFileURL(path.join(process.cwd(), "src/lib/import/docx/zip.ts")).href);
const { parseXml, isElement } = await import(pathToFileURL(path.join(process.cwd(), "src/lib/import/docx/xml.ts")).href);
const zip = readZip(new Uint8Array(fs.readFileSync("tmp/2025_WASSCE_OBJECTIVES.docx")));
const root = parseXml(zip.text("word/document.xml"));
const paras = [];
const walk = (el) => {
  if (el.name === "w:p") {
    paras.push(el);
    return;
  }
  for (const c of el.children) if (isElement(c)) walk(c);
};
walk(root);

function find(el, name, out = []) {
  if (el.name === name) out.push(el);
  for (const c of el.children) if (isElement(c)) find(c, name, out);
  return out;
}
function textOf(el) {
  let t = "";
  const go = (e) => {
    if (e.name === "w:t") t += e.children.filter((c) => typeof c === "string").join("");
    for (const c of e.children) if (isElement(c)) go(c);
  };
  go(el);
  return t;
}

const summary = {};
for (const idx of [18, 22, 25]) {
  const p = paras[idx];
  const anchors = find(p, "wp:anchor");
  const shapes = find(p, "wps:wsp").map((sp) => {
    const geom = find(sp, "a:prstGeom")[0];
    const tx = find(sp, "w:txbxContent")[0];
    return { geom: geom?.attrs?.prst, text: tx ? textOf(tx) : null };
  });
  const positions = anchors.map((a) => ({
    name: find(a, "wp:docPr")[0]?.attrs?.name,
    x: find(a, "wp:posOffset")[0]?.children?.find((c) => typeof c === "string") ?? find(find(a, "wp:positionH")[0] || a, "wp:posOffset")[0],
    posOffsets: find(a, "wp:posOffset").map((n) => n.children.filter((c) => typeof c === "string").join("")),
    extent: find(a, "wp:extent")[0]?.attrs,
  }));
  summary[idx + 1] = { shapes, positions };
}
fs.writeFileSync("tmp/diag-q3-geom.json", JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
