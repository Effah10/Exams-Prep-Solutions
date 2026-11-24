import { readFileSync } from "fs";
import { readZip } from "../src/lib/import/docx/zip.ts";
import { readBlocks } from "../src/lib/import/docx/wordml.ts";
import { extractPaperDocx, recoverDocxAssets } from "../src/lib/import/docx/index.ts";

const buf = readFileSync("tmp/COMPLETE-2025-local.docx");
const paper = extractPaperDocx(buf);
const recovered = recoverDocxAssets(buf);
const zip = readZip(buf);
const blocks = readBlocks({
  document: zip.text("word/document.xml"),
  styles: zip.text("word/styles.xml"),
  numbering: zip.text("word/numbering.xml"),
});

const obj = paper.status === "ok" ? paper.result.sections.find((s) => s.kind === "objective") : null;
const q19 = obj?.extraction?.questions?.find((q) => q.sourceNumber === 19);
console.log("Q19 extracted", {
  stem: q19?.questionText?.slice(0, 160),
  answer: q19?.answer,
  explanation: q19?.explanation?.slice(0, 200),
  warnings: q19?.warnings?.map((w) => w.code + ":" + w.severity),
  media: q19?.assets || q19?.media || null,
});

// paragraphs around Q19
for (const b of blocks) {
  if (b.index < 145 || b.index > 165) continue;
  const t = (b.text || "").replace(/\s+/g, " ").trim();
  const media = b.mediaRefs?.length ? b.mediaRefs : b.unsupported?.filter((u) => u.kind === "image");
  console.log(b.index, b.kind, media ? JSON.stringify(media).slice(0, 120) : "-", JSON.stringify(t.slice(0, 100)));
}

if (recovered.status === "ok") {
  const hits = recovered.assets.filter((a) => /image1|rId5|160/.test(a.sourcePath + a.id + String(a.paragraph ?? "")));
  console.log("recovered hits", hits.map((a) => ({ id: a.id, path: a.sourcePath, para: a.paragraph, mime: a.mime })));
}
