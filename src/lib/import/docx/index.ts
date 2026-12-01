import { extractQuestions, type ExtractOptions, type ExtractionResult } from "./extract.ts";
import { attachMediaTargets, collectBlockMediaRefs, resolveMediaRefs, type RecoveredDocxAsset } from "./media.ts";
import { extractPaperSections, type PaperExtractionResult } from "./paper.ts";
import { readBlocks } from "./wordml.ts";
import { DEFAULT_ZIP_LIMITS, readZip, ZipError, type ZipLimits } from "./zip.ts";
import { XmlError } from "./xml.ts";

export type DocxExtraction = { status: "ok"; result: ExtractionResult } | { status: "rejected"; code: string; message: string };
export type PaperDocxExtraction = { status: "ok"; result: PaperExtractionResult } | { status: "rejected"; code: string; message: string };

export const MAX_DOCX_BYTES = 10 * 1024 * 1024;

/**
 * Extracts objective questions from a DOCX upload. Pure and synchronous: no network, no storage,
 * no external services. Malformed or unsafe packages are rejected with a reason, never partially read.
 */
export function extractDocx(input: Uint8Array, options: ExtractOptions & { limits?: ZipLimits } = {}): DocxExtraction {
  const read = readDocxBlocks(input, options.limits);
  return read.status === "rejected" ? read : { status: "ok", result: extractQuestions(read.blocks, options) };
}

/** Local prototype for mixed/objective/theory section extraction. It uses the production reader and limits. */
export function extractPaperDocx(input: Uint8Array, options: { limits?: ZipLimits } = {}): PaperDocxExtraction {
  const read = readDocxBlocks(input, options.limits);
  return read.status === "rejected" ? read : { status: "ok", result: extractPaperSections(read.blocks) };
}

function readDocxBlocks(input: Uint8Array, limits?: ZipLimits): { status: "ok"; blocks: ReturnType<typeof readBlocks>; zip: ReturnType<typeof readZip>; rels: string | null } | { status: "rejected"; code: string; message: string } {
  if (input.byteLength > MAX_DOCX_BYTES) return { status: "rejected", code: "file_too_large", message: "The document is larger than 10 MB." };
  try {
    const zip = readZip(input, limits ?? DEFAULT_ZIP_LIMITS);
    const document = zip.text("word/document.xml");
    if (!document) return { status: "rejected", code: "not_docx", message: "The package has no Word document part." };
    if (zip.has("word/vbaProject.bin")) return { status: "rejected", code: "macro_document", message: "Macro-enabled documents are not accepted." };
    const rels = zip.text("word/_rels/document.xml.rels");
    const blocks = readBlocks({ document, styles: zip.text("word/styles.xml"), numbering: zip.text("word/numbering.xml") });
    attachMediaTargets(blocks, rels);
    return { status: "ok", blocks, zip, rels };
  } catch (error) {
    if (error instanceof ZipError) return { status: "rejected", code: error.code, message: error.message };
    if (error instanceof XmlError) return { status: "rejected", code: "malformed_xml", message: error.message };
    return { status: "rejected", code: "unreadable", message: "The document could not be read." };
  }
}

/** Recover embedded media bytes and synthesised shape-diagram SVGs for extracted assets. */
export function recoverDocxAssets(input: Uint8Array, limits?: ZipLimits): { status: "ok"; assets: RecoveredDocxAsset[] } | { status: "rejected"; code: string; message: string } {
  const read = readDocxBlocks(input, limits);
  if (read.status === "rejected") return read;
  const refs = collectBlockMediaRefs(read.blocks);
  const embedded = resolveMediaRefs(read.zip, refs, read.rels);
  const extracted = extractQuestions(read.blocks);
  const synthetic: RecoveredDocxAsset[] = [];
  for (const question of extracted.questions) {
    for (const asset of question.assets ?? []) {
      if (!asset.bytes?.byteLength || !asset.recoverable) continue;
      synthetic.push({
        key: asset.key,
        paragraph: asset.paragraph,
        embedId: asset.embedId,
        path: asset.path,
        mime: asset.mime,
        bytes: asset.bytes,
        role: asset.role,
        alt: asset.alt,
      });
      for (const sourceParagraph of asset.sourceParagraphs ?? [asset.paragraph]) {
        if (sourceParagraph === asset.paragraph) continue;
        synthetic.push({
          key: `${asset.key}#p${sourceParagraph}`,
          paragraph: sourceParagraph,
          embedId: asset.embedId,
          path: asset.path,
          mime: asset.mime,
          bytes: asset.bytes,
          role: asset.role,
          alt: asset.alt,
        });
      }
    }
  }
  return { status: "ok", assets: [...embedded, ...synthetic] };
}

export type { ExtractionResult, ExtractedQuestion, ExtractionWarning } from "./extract.ts";
export type { PaperExtractionResult, PaperSection } from "./paper.ts";
export type { ExtractedTheoryQuestion, TheoryExtractionResult, TheoryPart, TheoryWarning } from "./theory.ts";
