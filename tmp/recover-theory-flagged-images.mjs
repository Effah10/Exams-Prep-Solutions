import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { extractPaperDocx, recoverDocxAssets } from "../src/lib/import/docx/index.ts";
import { readZip } from "../src/lib/import/docx/zip.ts";

// Inspect media tied to theory flagged paragraphs by re-parsing via extract + recover.
const buf = readFileSync("tmp/COMPLETE-2025-local.docx");
const paper = extractPaperDocx(buf);
const recovered = recoverDocxAssets(buf);
if (paper.status !== "ok" || recovered.status !== "ok") throw new Error("extract failed");

const theory = paper.result.sections.find((s) => s.kind === "theory");
if (theory?.kind !== "theory") throw new Error("no theory");

mkdirSync("tmp/theory-flagged-media", { recursive: true });
const byKey = new Map(recovered.assets.map((a) => [a.key, a]));

const targets = [1, 2, 3].map((n) => theory.extraction.questions.find((q) => q.sourceNumber === n)).filter(Boolean);
const report = [];

for (const q of targets) {
  const paras = new Set(q.warnings.filter((w) => w.code === "unsupported_content").flatMap((w) => w.paragraphs || []));
  // Theory extract stores unsupported kinds but not always media keys; recover by paragraph from recovered assets.
  const assets = recovered.assets.filter((a) => paras.has(a.paragraph));
  const saved = [];
  for (const asset of assets) {
    const ext = (asset.mime || "image/png").includes("jpeg") ? "jpg" : "png";
    const name = `q${q.sourceNumber}-p${asset.paragraph}-${asset.key.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 60)}.${ext}`;
    writeFileSync(`tmp/theory-flagged-media/${name}`, Buffer.from(asset.bytes));
    saved.push({
      name,
      paragraph: asset.paragraph,
      mime: asset.mime,
      bytes: asset.bytes.length,
      path: asset.path,
    });
  }
  report.push({
    n: q.sourceNumber,
    unsupportedParas: [...paras],
    unsupportedKinds: q.unsupported?.map((u) => u.kind) ?? [],
    recoveredForParas: saved,
    partB: q.parts.find((p) => p.label.toLowerCase() === "b")?.prompt?.slice(0, 200) ?? null,
  });
}

writeFileSync("tmp/theory-flagged-media/index.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
