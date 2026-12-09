import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { extractDocx } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/index.ts")).href);
const { readDocxBlocks } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/wordml.ts")).href).catch(() => ({}));

// Prefer public extract path; dump block text via unzip of document.xml if needed.
import { inflateRawSync } from "node:zlib";

function unzipEntries(buf) {
  const entries = new Map();
  let offset = 0;
  while (offset + 4 < buf.length && buf.readUInt32LE(offset) === 0x04034b50) {
    const method = buf.readUInt16LE(offset + 8);
    const comp = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extra = buf.readUInt16LE(offset + 28);
    const name = buf.subarray(offset + 30, offset + 30 + nameLen).toString("utf8");
    const start = offset + 30 + nameLen + extra;
    const data = buf.subarray(start, start + comp);
    const raw = method === 8 ? inflateRawSync(data) : data;
    entries.set(name, raw.toString("utf8"));
    offset = start + comp;
  }
  return entries;
}

const buf = readFileSync(path.join(root, "scripts/fixtures/2020-NOV-OBJ-EDITED.docx"));
const xml = unzipEntries(buf).get("word/document.xml") || "";
const paras = [...xml.matchAll(/<w:p[\s\S]*?<\/w:p>/g)].map((m) =>
  [...m[0].matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g)].map((t) => t[1]).join(""),
);
const find = (re) => paras.findIndex((t) => re.test(t));
for (const [label, re] of [
  ["Q30", /salt produced from the reaction/i],
  ["Q37", /Radioisotopes are used/i],
]) {
  const i = find(re);
  console.log("====", label, "at", i);
  for (let n = i; n < i + 10 && n < paras.length; n++) console.log(n, JSON.stringify(paras[n]));
}

const out = extractDocx(buf);
console.log("extracted", out.status, out.status === "ok" ? out.result.questions.length : out);
