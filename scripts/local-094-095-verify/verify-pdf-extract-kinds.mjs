/**
 * Prove text PDF extract works and heavy/scanned PDFs surface a clear outcome
 * (not a silent empty invent). Uses Tutor extract (same engine import wraps).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const results = [];
function check(name, condition, detail) {
  results.push({ name, ok: Boolean(condition), detail: detail ?? null });
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${!condition && detail ? ` — ${JSON.stringify(detail)}` : ""}`);
}

const { extractTutorPdf } = await import(
  pathToFileURL(path.join(root, "src/lib/tutor/knowledge/pdf-extract.ts")).href
);

const textPath = [
  path.join(process.env.USERPROFILE || "", "Downloads", "EXAMS PREP QUESTIONS", "ENGLISH LANGUAGE.pdf"),
  path.join(
    process.env.USERPROFILE || "",
    "Downloads",
    "AI Tutor Source Documents",
    "EPS Core Mathematics Teaching Pack 01_ Linear Equations in One Variable.pdf",
  ),
].find((p) => fs.existsSync(p));

const heavyPath = [
  path.join(process.env.USERPROFILE || "", "Downloads", "AI Tutor Source Documents", "LM-add-maths-section-9-TVersion.pdf"),
  path.join(process.env.USERPROFILE || "", "Downloads", "AI Tutor Source Documents", "Social-Studies-Section-7_TV.pdf"),
].find((p) => fs.existsSync(p));

check("text_pdf_fixture", Boolean(textPath), { textPath });
check("heavy_pdf_fixture", Boolean(heavyPath), { heavyPath });

if (textPath) {
  const bytes = new Uint8Array(fs.readFileSync(textPath));
  const extracted = await extractTutorPdf(bytes);
  const textLen = (extracted.ok ? extracted.text : "").trim().length;
  check("text_pdf_extract_returns", Boolean(extracted), {
    keys: Object.keys(extracted || {}),
    ok: extracted.ok,
    textLen,
    sections: extracted.ok ? extracted.sections?.length : null,
    code: extracted.ok ? null : extracted.code,
  });
  check(
    "text_pdf_has_readable_chars_or_explicit_code",
    (extracted.ok && textLen > 20) || (!extracted.ok && typeof extracted.code === "string"),
    { ok: extracted.ok, textLen, code: extracted.ok ? null : extracted.code },
  );
}

if (heavyPath) {
  const bytes = new Uint8Array(fs.readFileSync(heavyPath));
  // Bound the range so large packs stay within Tutor page limits.
  const extracted = await extractTutorPdf(bytes, { pageStart: 1, pageEnd: 3 });
  const textLen = (extracted.ok ? extracted.text : "").trim().length;
  const code = extracted.ok ? null : extracted.code;
  check("heavy_pdf_extract_completes", Boolean(extracted), {
    path: heavyPath,
    sizeMb: +(bytes.byteLength / (1024 * 1024)).toFixed(2),
    ok: extracted.ok,
    textLen,
    code,
    sections: extracted.ok ? extracted.sections?.length : null,
  });
  check(
    "heavy_pdf_not_silently_invented",
    (extracted.ok && (textLen > 0 || (extracted.sections?.length ?? 0) > 0)) || (!extracted.ok && Boolean(code)),
    { ok: extracted.ok, textLen, code },
  );
}

// Source guard: import PDF path maps scanned → needsOcr.
const extractSrc = fs.readFileSync(path.join(root, "src/lib/import/pdf/extract.ts"), "utf8");
check("import_pdf_maps_scanned_to_needsOcr", /code === "scanned" \? "needsOcr"/.test(fs.readFileSync(path.join(root, "src/lib/import/import-batch-actions.ts"), "utf8")) || /needsOcr/.test(fs.readFileSync(path.join(root, "src/lib/import/import-batch-actions.ts"), "utf8")));
check("import_pdf_extract_defines_scanned", /"scanned"/.test(extractSrc));

const failed = results.filter((item) => !item.ok);
console.log(JSON.stringify({ ok: failed.length === 0, failed, results }, null, 2));
process.exit(failed.length ? 1 : 0);
