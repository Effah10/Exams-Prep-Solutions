import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { recoverDocxAssets } from "../src/lib/import/docx/index.ts";

const buf = readFileSync("tmp/COMPLETE-2025-local.docx");
const recovered = recoverDocxAssets(buf);
if (recovered.status !== "ok") throw new Error("fail");
mkdirSync("tmp/theory-flagged-media", { recursive: true });
const around = recovered.assets.filter((a) => a.paragraph >= 420 && a.paragraph <= 500);
const out = [];
for (const a of around) {
  const ext = (a.mime || "").includes("jpeg") ? "jpg" : "png";
  const base = a.path.split("/").pop() || a.key;
  const name = `p${a.paragraph}-${base}.${ext}`.replace(/\.png\.png$/, ".png").replace(/\.jpg\.jpg$/, ".jpg");
  writeFileSync(`tmp/theory-flagged-media/${name}`, Buffer.from(a.bytes));
  out.push({ paragraph: a.paragraph, path: a.path, mime: a.mime, bytes: a.bytes.length, name });
}
writeFileSync("tmp/theory-flagged-media/around.json", JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
