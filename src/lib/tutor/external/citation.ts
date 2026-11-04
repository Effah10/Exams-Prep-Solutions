/**
 * Page-aware external citation excerpts for official PDFs.
 * Extraction markers stay in stored content for provenance; displayed quotes are cleaned.
 */

import { parseTutorPdfExtraction } from "../knowledge/pdf-extract.ts";
import { tutorTokens } from "../knowledge/retrieve.ts";
import type { TutorExternalCitation, TutorExternalCitationPassage } from "./types.ts";

export { formatCitationPagesLabel } from "./citation-format.ts";

const FRAME = new Set(["approved", "official", "regulation", "regulations", "candidate", "candidates", "examination", "waec", "ghana"]);
const PDF_MARKER_LINE = /^---\s*pdf-page\s+[1-9]\d{0,3}\s*---$/i;
const PDF_PAGE_HEADING = /^#\s*PDF page\s+[1-9]\d{0,3}(?:\s+part\s+\d+)?\s*$/i;

function contentTokens(text: string) {
  return tutorTokens(text).filter((token) => token.length >= 4 && !FRAME.has(token));
}

export function stripPdfExtractionMarkers(text: string): string {
  return text
    .split(/\r?\n/)
    .filter((line) => {
      const trimmed = line.trim();
      return trimmed !== "" && !PDF_MARKER_LINE.test(trimmed) && !PDF_PAGE_HEADING.test(trimmed);
    })
    .join("\n")
    .replace(/\s+/g, " ")
    .trim();
}

export function deriveOfficialPdfDocumentTitle(content: string, fallback = "Official examination manual"): string {
  const cleaned = stripPdfExtractionMarkers(content);
  const scope = cleaned.match(
    /WEST AFRICAN SENIOR SCHOOL CERTIFICATE EXAMINATION FOR (?:PRIVATE|SCHOOL) CANDIDATES,?\s*20\d{2}(?:\s*[-–]\s*SECOND SERIES)?(?:\s+MANUAL FOR REGISTRATION)?/i,
  );
  if (scope) return scope[0]!.replace(/\s+/g, " ").trim();
  const short = cleaned.slice(0, 140).replace(/\s+/g, " ").trim();
  if (short && !/^PDF page\b/i.test(short)) return short;
  return fallback;
}

export function extractSittingScopeLabel(content: string): string | null {
  const cleaned = stripPdfExtractionMarkers(content);
  const match = cleaned.match(
    /WEST AFRICAN SENIOR SCHOOL CERTIFICATE EXAMINATION FOR (?:PRIVATE|SCHOOL) CANDIDATES,?\s*20\d{2}(?:\s*[-–]\s*SECOND SERIES)?/i,
  );
  return match ? match[0]!.replace(/\s+/g, " ").trim() : null;
}

function scorePageBody(body: string, question: string): number {
  const windowLower = body.toLocaleLowerCase("en");
  const qTokens = contentTokens(question);
  let score = 0;
  for (const token of qTokens) {
    if (windowLower.includes(token)) score += 1;
  }
  if (/SPECIAL WARNING ON MOBILE PHONES/i.test(body)) score += 8;
  else if (/\bspecial warning\b/i.test(body)) score += 4;
  if (/\bunder no circumstance/i.test(body)) score += 3;
  if (/\b(must not|prohibited|not allowed|not be (?:brought|taken))\b/i.test(body)) score += 2;
  if (/mobile\s+phones?|electronic communication/i.test(body) && /examination (?:hall|room)/i.test(body)) {
    score += 6;
  }
  if (/\b20\d{2}\b/.test(body)) score += 1;
  if (/private candidates?/i.test(body)) score += 1;
  return score;
}

function cleanPageQuote(body: string, maxChars: number): string {
  let text = body.replace(/\s+/g, " ").trim();
  // Prefer starting at a warning/rule cue when present.
  const cue = text.search(/SPECIAL WARNING ON MOBILE PHONES|\bUnder no circumstance|\bmobile phones?\b/i);
  if (cue > 0 && cue < text.length - 80) text = text.slice(cue);
  if (text.length <= maxChars) return text;
  const cut = text.lastIndexOf(" ", maxChars);
  return text.slice(0, cut > maxChars * 0.6 ? cut : maxChars).trim();
}

function withPdfPage(url: string, page: number | null): string {
  if (page == null || page < 1) return url.split("#")[0]!;
  try {
    const parsed = new URL(url);
    parsed.hash = `page=${page}`;
    return parsed.toString();
  } catch {
    return `${url.split("#")[0]}#page=${page}`;
  }
}

export type BuiltExternalExcerpt = {
  evidenceText: string;
  documentTitle: string;
  scopeLabel: string | null;
  pages: number[];
  primaryPage: number | null;
  preview: string;
  passages: TutorExternalCitationPassage[];
};

/**
 * Build a page-aware excerpt from marker-preserving PDF content (or plain HTML body).
 * Does not invent page numbers when markers are absent.
 */
export function buildQuestionRelevantExcerpt(content: string, question: string, maxChars = 700): BuiltExternalExcerpt {
  const parsed = parseTutorPdfExtraction(content);
  const scopeLabel = extractSittingScopeLabel(content);
  const documentTitle = deriveOfficialPdfDocumentTitle(content);

  if (parsed.sections.length > 0) {
    const ranked = parsed.sections
      .map((section) => ({
        page: section.pageStart,
        body: section.bodyText,
        score: scorePageBody(section.bodyText, question),
      }))
      .filter((row) => row.score > 0)
      .sort((left, right) => right.score - left.score || (left.page ?? 0) - (right.page ?? 0));

    // Keep a second supporting page when it is still clearly on-topic (noncontiguous rules).
    const chosen = ranked.slice(0, 2).filter((row, index, all) => index === 0 || row.score >= Math.max(3, all[0]!.score - 10));
    const primaryPage = chosen[0]?.page ?? null;
    const passages: TutorExternalCitationPassage[] = [...chosen]
      .sort((left, right) => (left.page ?? 0) - (right.page ?? 0))
      .map((row) => ({
        page: row.page,
        text: cleanPageQuote(row.body, Math.min(420, maxChars)),
      }))
      .filter((row) => row.text.length >= 40);
    const pages = [...new Set(passages.map((row) => row.page).filter((page): page is number => page != null))].sort(
      (a, b) => a - b,
    );

    if (passages.length === 0) {
      const fallback = stripPdfExtractionMarkers(content).slice(0, maxChars);
      return {
        evidenceText: [scopeLabel, fallback].filter(Boolean).join(". ").replace(/\s+/g, " ").trim(),
        documentTitle,
        scopeLabel,
        pages: [],
        primaryPage: null,
        preview: fallback.slice(0, 280),
        passages: [{ page: null, text: fallback }],
      };
    }

    const previewPassage = passages.find((passage) => passage.page === primaryPage) ?? passages[0]!;
    const preview = previewPassage.text.slice(0, 280);
    const evidenceParts = [scopeLabel, /\bwassce\b/i.test(content) ? "WASSCE" : null, ...passages.map((part) => part.text)].filter(
      Boolean,
    ) as string[];
    let evidenceText = evidenceParts.join(". ").replace(/\s+/g, " ").trim();
    if (evidenceText.length > maxChars) {
      const cut = evidenceText.lastIndexOf(" ", maxChars);
      evidenceText = evidenceText.slice(0, cut > maxChars * 0.6 ? cut : maxChars).trim();
    }
    return {
      evidenceText,
      documentTitle,
      scopeLabel,
      pages,
      primaryPage,
      preview,
      passages,
    };
  }

  // HTML / unmarked body: keep prior windowing behaviour without inventing page numbers.
  const normalized = stripPdfExtractionMarkers(content);
  const lower = normalized.toLocaleLowerCase("en");
  const qTokens = contentTokens(question);
  const anchors: number[] = [];
  for (const token of qTokens) {
    let from = 0;
    while (from < lower.length && anchors.length < 48) {
      const idx = lower.indexOf(token, from);
      if (idx < 0) break;
      anchors.push(idx);
      from = idx + Math.max(token.length, 1);
    }
  }
  for (const pattern of [/special warning on mobile phones/gi, /mobile phones?/gi, /examination hall/gi]) {
    for (const match of normalized.matchAll(pattern)) {
      if (typeof match.index === "number") anchors.push(match.index);
    }
  }
  let start = 0;
  let bestScore = -1;
  for (const anchor of anchors) {
    const at = Math.max(0, anchor - Math.floor(maxChars * 0.2));
    const window = normalized.slice(at, at + maxChars);
    const score = scorePageBody(window, question);
    if (score > bestScore) {
      bestScore = score;
      start = at;
    }
  }
  let from = start;
  let to = Math.min(normalized.length, start + maxChars);
  if (from > 0) {
    const nextSpace = normalized.indexOf(" ", from);
    if (nextSpace > 0 && nextSpace - from < 48) from = nextSpace + 1;
  }
  if (to < normalized.length) {
    const prevSpace = normalized.lastIndexOf(" ", to);
    if (prevSpace > from) to = prevSpace;
  }
  let quote = normalized.slice(from, to).trim();
  if (scopeLabel && !quote.toLocaleLowerCase("en").includes(scopeLabel.toLocaleLowerCase("en").slice(0, 40))) {
    quote = `${scopeLabel}. ${quote}`.replace(/\s+/g, " ").trim();
  }
  if (/\bwassce\b/i.test(normalized) && !/\bwassce\b/i.test(quote)) quote = `WASSCE. ${quote}`;
  if (quote.length > maxChars) {
    const cut = quote.lastIndexOf(" ", maxChars);
    quote = quote.slice(0, cut > maxChars * 0.6 ? cut : maxChars).trim();
  }
  return {
    evidenceText: quote,
    documentTitle,
    scopeLabel,
    pages: [],
    primaryPage: null,
    preview: quote.slice(0, 280),
    passages: [{ page: null, text: quote }],
  };
}

export function citationFromExcerpt(input: {
  url: string;
  host: string;
  publishedAt: string | null;
  retrievedAt: string;
  built: BuiltExternalExcerpt;
  fallbackTitle?: string;
}): TutorExternalCitation {
  const primary = input.built.primaryPage;
  return {
    url: withPdfPage(input.url, primary),
    title: input.built.documentTitle || input.fallbackTitle || "Official examination manual",
    host: input.host,
    excerpt: input.built.evidenceText,
    publishedAt: input.publishedAt,
    retrievedAt: input.retrievedAt,
    pages: input.built.pages,
    scopeLabel: input.built.scopeLabel,
    preview: input.built.preview,
    passages: input.built.passages,
  };
}

