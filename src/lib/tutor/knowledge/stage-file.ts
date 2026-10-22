import { extractTutorPdf, type TutorPdfProblem } from "./pdf-extract.ts";
import { TUTOR_MAX_ORIGINAL_BYTES } from "./limits.ts";

export type TutorFileProblem = "invalid" | "too_large" | TutorPdfProblem;

export type PreparedTutorFile = {
  filename: string;
  kind: "text" | "pdf";
  extractionText: string | null;
  notes: string[];
};

function fileName(filename: string) {
  return filename.split(/[/\\]/).pop()?.trim() ?? "";
}

/** Checks the bytes, not only the extension. A PDF is extracted before it is stored. */
export async function prepareTutorOriginal(filename: string, bytes: Uint8Array): Promise<{ ok: true; file: PreparedTutorFile } | { ok: false; code: TutorFileProblem }> {
  const name = fileName(filename);
  if (name.length < 1 || name.length > 180 || bytes.byteLength < 1) return { ok: false, code: "invalid" };
  if (bytes.byteLength > TUTOR_MAX_ORIGINAL_BYTES) return { ok: false, code: "too_large" };
  if (/\.pdf$/i.test(name)) {
    const extracted = await extractTutorPdf(bytes);
    if (!extracted.ok) return extracted;
    return { ok: true, file: { filename: name, kind: "pdf", extractionText: extracted.text, notes: extracted.notes } };
  }
  if (!/\.(txt|md)$/i.test(name)) return { ok: false, code: "invalid" };
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, code: "invalid" };
  }
  return { ok: true, file: { filename: name, kind: "text", extractionText: null, notes: [] } };
}
