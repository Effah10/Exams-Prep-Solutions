import {
  parseAnswerKeyHeaderDefaults,
  parseAnswerKeyText,
  type AnswerKeyParseResult,
  type AnswerKeySourceChunk,
} from "../answer-key.ts";
import { extractQuestions, runsToRich, type ExtractOptions, type ExtractionResult } from "./extract.ts";
import { attachMediaTargets, collectBlockMediaRefs, resolveMediaRefs, type RecoveredDocxAsset } from "./media.ts";
import { extractPaperSections, type PaperExtractionResult } from "./paper.ts";
import { readBlocks, type Block, type Paragraph } from "./wordml.ts";
import { DEFAULT_ZIP_LIMITS, readZip, ZipError, type ZipLimits } from "./zip.ts";
import { XmlError } from "./xml.ts";

export type DocxExtraction = { status: "ok"; result: ExtractionResult } | { status: "rejected"; code: string; message: string };
export type PaperDocxExtraction = { status: "ok"; result: PaperExtractionResult } | { status: "rejected"; code: string; message: string };
export type AnswerKeyDocxExtraction =
  | { status: "ok"; result: AnswerKeyParseResult }
  | { status: "rejected"; code: string; message: string };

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
export function extractPaperDocx(
  input: Uint8Array,
  options: { limits?: ZipLimits; declaredKind?: "objective" | "theory" } = {},
): PaperDocxExtraction {
  const read = readDocxBlocks(input, options.limits);
  return read.status === "rejected"
    ? read
    : { status: "ok", result: extractPaperSections(read.blocks, { declaredKind: options.declaredKind }) };
}

const ANSWER_THEORY_STOP = /^\s*(?:THEORY|ESSAY|SECTION\s+B|PAPER\s+2)\b/i;
const TYPED_ANSWER_NUMBER = /^\s*(?:Q(?:uestion)?\s*)?(\d{1,3})[.)]\s+\S/i;

function extractAnswerKeyChunksFromBlocks(blocks: Block[]): {
  chunks: AnswerKeySourceChunk[];
  headerLines: string[];
} {
  const paragraphs = blocks.filter((block): block is Paragraph => block.kind === "paragraph");
  const objectiveParagraphs: Paragraph[] = [];
  for (const paragraph of paragraphs) {
    const trimmed = paragraph.text.trim();
    if (!trimmed) continue;
    if (objectiveParagraphs.length > 0 && ANSWER_THEORY_STOP.test(trimmed)) {
      break;
    }
    objectiveParagraphs.push(paragraph);
  }

  const hasDecimalList = objectiveParagraphs.some((p) => p.list?.format === "decimal" && p.list.level === 0);
  if (hasDecimalList) {
    const headerLines: string[] = [];
    const chunks: AnswerKeySourceChunk[] = [];
    let current: { questionNumber: number; lines: string[] } | null = null;
    for (const paragraph of objectiveParagraphs) {
      const rich = runsToRich(paragraph.runs).trim();
      if (!rich) continue;
      if (paragraph.list?.format === "decimal" && paragraph.list.level === 0 && paragraph.list.value != null) {
        if (current) chunks.push({ questionNumber: current.questionNumber, text: current.lines.join("\n") });
        current = { questionNumber: paragraph.list.value, lines: [rich] };
        continue;
      }
      if (!current) {
        headerLines.push(paragraph.text.trim());
      } else {
        current.lines.push(rich);
      }
    }
    if (current) chunks.push({ questionNumber: current.questionNumber, text: current.lines.join("\n") });
    return { chunks, headerLines };
  }

  // Fallback for typed-number answer sheets ("1. ... \n ... 2. ...") or legacy "B = ... SSSCE 1997 Qu 27" docs.
  const hasTypedNumbers = objectiveParagraphs.filter((p) => TYPED_ANSWER_NUMBER.test(p.text)).length >= 2;
  if (hasTypedNumbers) {
    const headerLines: string[] = [];
    const chunks: AnswerKeySourceChunk[] = [];
    let current: { questionNumber: number; lines: string[] } | null = null;
    for (const paragraph of objectiveParagraphs) {
      const rich = runsToRich(paragraph.runs).trim();
      if (!rich) continue;
      const numMatch = TYPED_ANSWER_NUMBER.exec(paragraph.text);
      if (numMatch) {
        if (current) chunks.push({ questionNumber: current.questionNumber, text: current.lines.join("\n") });
        current = { questionNumber: Number(numMatch[1]), lines: [rich] };
        continue;
      }
      if (!current) headerLines.push(paragraph.text.trim());
      else current.lines.push(rich);
    }
    if (current) chunks.push({ questionNumber: current.questionNumber, text: current.lines.join("\n") });
    return { chunks, headerLines };
  }

  // Legacy answer-key documents without decimal list numbering (e.g. "B = ... SSSCE 1997 Qu 27").
  const extracted = extractQuestions(blocks);
  return {
    chunks: extracted.questions.map((question) => ({ text: question.questionText })),
    headerLines: [],
  };
}

/** Extracts objective answer-key entries from a DOCX, preserving Word numbering and math formulas. */
export function extractAnswerKeyDocx(input: Uint8Array, options: { limits?: ZipLimits } = {}): AnswerKeyDocxExtraction {
  const read = readDocxBlocks(input, options.limits);
  if (read.status === "rejected") return read;
  const { chunks, headerLines } = extractAnswerKeyChunksFromBlocks(read.blocks);
  const defaults = parseAnswerKeyHeaderDefaults(headerLines);
  return { status: "ok", result: parseAnswerKeyText(chunks, { defaults }) };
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
