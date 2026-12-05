import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const { extractDocx, recoverDocxAssets } = await import(pathToFileURL(path.join(process.cwd(), "src/lib/import/docx/index.ts")).href);
const bytes = new Uint8Array(fs.readFileSync("tmp/2025_WASSCE_OBJECTIVES.docx"));
const out = extractDocx(bytes);
if (out.status !== "ok") throw new Error(out.message);
const q3 = out.result.questions.find((q) => q.sourceNumber === 3);
const q9 = out.result.questions.find((q) => q.sourceNumber === 9);
console.log(
  JSON.stringify(
    {
      q3: {
        reviewStatus: q3.reviewStatus,
        warnings: q3.warnings.filter((w) => w.code === "unsupported_content"),
        unsupported: q3.unsupported,
        assets: (q3.assets || []).map((a) => ({
          key: a.key,
          mime: a.mime,
          recoverable: a.recoverable,
          paragraphs: a.sourceParagraphs,
          bytes: a.bytes?.byteLength,
          role: a.role,
        })),
        explanation: q3.explanation,
        stemHasWorking: /1\.2/.test(q3.stem),
      },
      q9: {
        reviewStatus: q9.reviewStatus,
        unsupported: q9.unsupported.length,
        explanation: q9.explanation,
      },
    },
    null,
    2,
  ),
);
const recovered = recoverDocxAssets(bytes);
if (recovered.status !== "ok") throw new Error(recovered.message);
const svgs = recovered.assets.filter((a) => a.mime === "image/svg+xml");
console.log(
  "recovered svgs",
  svgs.map((a) => ({ p: a.paragraph, n: a.bytes.byteLength, key: a.key })),
);
if (svgs[0]) fs.writeFileSync("tmp/q3-recovered-diagram.svg", Buffer.from(svgs[0].bytes));
