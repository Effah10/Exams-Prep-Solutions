/**
 * Reproduce EPS Core Maths pack extraction through the same helpers as the
 * bulk upload action, including a Hostinger-like cwd without node_modules.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pdfName = "EPS Core Mathematics Teaching Pack 01_ Linear Equations in One Variable (1).pdf";
const pdfPath = path.join(process.env.USERPROFILE || "", "Downloads", "AI Tutor Source Documents", pdfName);
const seal = process.env.TUTOR_PDF_EXTRACTION_SEAL?.trim() || "";
const bytes = fs.readFileSync(pdfPath);
const wrong = fs.mkdtempSync(path.join(os.tmpdir(), "eps-core-probe-"));

const previous = process.cwd();
process.chdir(wrong);
try {
  const { extractTutorPdf } = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/pdf-extract.ts")).href);
  const { resolveTutorPdfStandardFonts } = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/pdf-standard-fonts.ts")).href);
  const fonts = resolveTutorPdfStandardFonts();
  const extracted = await extractTutorPdf(bytes);
  console.log(JSON.stringify({
    filename: pdfName,
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    fonts,
    extractOk: extracted.ok,
    code: extracted.ok ? null : extracted.code,
    notes: extracted.ok ? extracted.notes : null,
    chars: extracted.ok ? extracted.text.length : 0,
    sealPresent: seal.length >= 32,
  }, null, 2));
  if (!extracted.ok) process.exit(1);
} finally {
  process.chdir(previous);
  fs.rmSync(wrong, { recursive: true, force: true });
}
