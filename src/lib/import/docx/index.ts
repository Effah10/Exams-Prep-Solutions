import { extractQuestions, type ExtractOptions, type ExtractionResult } from "./extract.ts";
import { readBlocks } from "./wordml.ts";
import { DEFAULT_ZIP_LIMITS, readZip, ZipError, type ZipLimits } from "./zip.ts";
import { XmlError } from "./xml.ts";

export type DocxExtraction = { status: "ok"; result: ExtractionResult } | { status: "rejected"; code: string; message: string };

export const MAX_DOCX_BYTES = 10 * 1024 * 1024;

/**
 * Extracts objective questions from a DOCX upload. Pure and synchronous: no network, no storage,
 * no external services. Malformed or unsafe packages are rejected with a reason, never partially read.
 */
export function extractDocx(input: Uint8Array, options: ExtractOptions & { limits?: ZipLimits } = {}): DocxExtraction {
  if (input.byteLength > MAX_DOCX_BYTES) return { status: "rejected", code: "file_too_large", message: "The document is larger than 10 MB." };
  try {
    const zip = readZip(input, options.limits ?? DEFAULT_ZIP_LIMITS);
    const document = zip.text("word/document.xml");
    if (!document) return { status: "rejected", code: "not_docx", message: "The package has no Word document part." };
    if (zip.has("word/vbaProject.bin")) return { status: "rejected", code: "macro_document", message: "Macro-enabled documents are not accepted." };
    const blocks = readBlocks({ document, styles: zip.text("word/styles.xml"), numbering: zip.text("word/numbering.xml") });
    return { status: "ok", result: extractQuestions(blocks, options) };
  } catch (error) {
    if (error instanceof ZipError) return { status: "rejected", code: error.code, message: error.message };
    if (error instanceof XmlError) return { status: "rejected", code: "malformed_xml", message: error.message };
    return { status: "rejected", code: "unreadable", message: "The document could not be read." };
  }
}

export type { ExtractionResult, ExtractedQuestion, ExtractionWarning } from "./extract.ts";
