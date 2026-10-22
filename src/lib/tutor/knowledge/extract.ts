import { TUTOR_MAX_SECTIONS } from "./limits.ts";

export type ExtractedTutorSection = {
  sectionLabel: string;
  pageStart: number | null;
  pageEnd: number | null;
  bodyText: string;
};

export type TutorExtraction = {
  sections: ExtractedTutorSection[];
  truncated: boolean;
};

const PAGE_MARKER = /^---\s*page(?:\s+(\d{1,4})(?:\s*-\s*(\d{1,4}))?)?\s*---$/i;
const HEADING = /^#{1,3}\s+(.+)$/;

function pages(startRaw: string | undefined, endRaw: string | undefined) {
  if (!startRaw) return { pageStart: null, pageEnd: null };
  const pageStart = Number(startRaw);
  const pageEnd = endRaw ? Number(endRaw) : pageStart;
  if (!Number.isInteger(pageStart) || !Number.isInteger(pageEnd) || pageStart < 1 || pageEnd < pageStart || pageEnd > 9999) {
    return { pageStart: null, pageEnd: null };
  }
  return { pageStart, pageEnd };
}

function sectionFrom(block: string, pageStart: number | null, pageEnd: number | null): ExtractedTutorSection | null {
  const lines = block.replace(/\r\n/g, "\n").split("\n");
  while (lines.length > 0 && lines[0].trim() === "") lines.shift();
  while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();
  if (lines.length === 0) return null;
  const heading = HEADING.exec(lines[0].trim());
  const sectionLabel = heading ? heading[1].trim() : "";
  const bodyLines = heading ? lines.slice(1) : lines;
  const bodyText = bodyLines.join("\n").trim();
  if (!bodyText) return null;
  return { sectionLabel, pageStart, pageEnd, bodyText };
}

/**
 * Splits a plain-text source on explicit `--- page ---` markers.
 * A marker without a number, or with an impossible range, leaves the pages null.
 * This does not guess page 1 and does not decide whether the text is a syllabus or a teaching note.
 */
export function extractTutorPlainText(text: string): TutorExtraction {
  const normalised = text.replace(/\r\n/g, "\n").replace(/^\uFEFF/, "");
  const lines = normalised.split("\n");
  const blocks: { text: string; pageStart: number | null; pageEnd: number | null }[] = [];
  let current: string[] = [];
  let pageStart: number | null = null;
  let pageEnd: number | null = null;

  const flush = () => {
    blocks.push({ text: current.join("\n"), pageStart, pageEnd });
    current = [];
  };

  for (const line of lines) {
    const marker = PAGE_MARKER.exec(line.trim());
    if (!marker) {
      current.push(line);
      continue;
    }
    flush();
    const parsed = pages(marker[1], marker[2]);
    pageStart = parsed.pageStart;
    pageEnd = parsed.pageEnd;
  }
  flush();

  const sections: ExtractedTutorSection[] = [];
  for (const block of blocks) {
    const section = sectionFrom(block.text, block.pageStart, block.pageEnd);
    if (section) sections.push(section);
  }
  return {
    sections: sections.slice(0, TUTOR_MAX_SECTIONS),
    truncated: sections.length > TUTOR_MAX_SECTIONS,
  };
}
