import type { ExtractedTutorSection, TutorExtraction } from "./extract.ts";
import { TUTOR_MAX_CURRICULUM_PAGES, TUTOR_MAX_EXTRACTION_CHARS, TUTOR_MAX_PDF_PAGES, TUTOR_MAX_PDF_TEXT_ITEMS, TUTOR_MAX_SECTION_CHARS, TUTOR_MAX_SECTIONS, TUTOR_PDF_EXTRACT_MS } from "./limits.ts";
import { tutorPdfStandardFontDataUrl } from "./pdf-standard-fonts.ts";
import { tutorPdfWorkerSrc } from "./pdf-worker.ts";

const PDF_PAGE = /^--- pdf-page ([1-9]\d{0,3}) ---$/;

export type TutorPdfProblem =
  | "encrypted"
  | "scanned"
  | "malformed"
  | "too_many_pages"
  | "too_long"
  | "timeout"
  | "unsupported"
  | "configuration"
  | "range";

const PDF_DIAGNOSTIC = "[tutor-pdf]";

function logPdfDiagnostic(detail: Record<string, unknown>) {
  console.error(PDF_DIAGNOSTIC, JSON.stringify(detail));
}

export type TutorPdfSuccess = {
  ok: true;
  text: string;
  sections: ExtractedTutorSection[];
  notes: string[];
};

type PositionedText = { text: string; x: number; y: number };

type PdfTextItem = { str?: string; transform?: number[] };

type PdfPage = { getTextContent: () => Promise<{ items: PdfTextItem[] }> };

type PdfDocument = {
  numPages: number;
  getPage: (page: number) => Promise<PdfPage>;
  destroy: () => Promise<void>;
};

type PdfLoadingTask = {
  promise: Promise<PdfDocument>;
  destroy: () => Promise<void>;
};

export function formatTutorPdfExtraction(sections: readonly ExtractedTutorSection[]) {
  return sections.map((section) => `--- pdf-page ${section.pageStart} ---\n# ${section.sectionLabel}\n${section.bodyText}`).join("\n\n");
}

/** Reads the stored extraction. Page numbers here are PDF positions, not printed labels. */
export function parseTutorPdfExtraction(text: string): TutorExtraction {
  const lines = text.replace(/\r\n/g, "\n").replace(/^\uFEFF/, "").split("\n");
  const sections: ExtractedTutorSection[] = [];
  let page: number | null = null;
  let current: string[] = [];
  const flush = () => {
    if (page === null) return;
    while (current.length > 0 && current[0].trim() === "") current.shift();
    while (current.length > 0 && current[current.length - 1].trim() === "") current.pop();
    const heading = current[0]?.match(/^#\s+(.+)$/);
    const sectionLabel = heading?.[1]?.trim() ?? "";
    const bodyText = (heading ? current.slice(1) : current).join("\n").trim();
    if (bodyText) sections.push({ sectionLabel, pageStart: page, pageEnd: page, bodyText });
    current = [];
  };
  for (const line of lines) {
    const marker = PDF_PAGE.exec(line.trim());
    if (!marker) {
      current.push(line);
      continue;
    }
    flush();
    page = Number(marker[1]);
  }
  flush();
  return { sections, truncated: sections.length > TUTOR_MAX_SECTIONS };
}

export function assemblePdfPage(items: readonly PositionedText[]) {
  const usable = items.filter((item) => item.text.trim() !== "");
  if (usable.length === 0) return { text: "", layout: false };
  const sorted = [...usable].sort((left, right) => right.y - left.y || left.x - right.x);
  const lines: PositionedText[][] = [];
  for (const item of sorted) {
    const line = lines.find((group) => Math.abs(group[0].y - item.y) <= 2);
    if (line) line.push(item);
    else lines.push([item]);
  }
  let layout = false;
  const slots = new Map<number, number>();
  const rendered: string[] = [];
  for (const line of lines) {
    line.sort((left, right) => left.x - right.x);
    for (let index = 1; index < line.length; index += 1) {
      if (line[index].x - line[index - 1].x > 80) layout = true;
    }
    if (line.length >= 3) {
      for (const item of line) {
        const slot = Math.round(item.x / 8);
        slots.set(slot, (slots.get(slot) ?? 0) + 1);
      }
    }
    rendered.push(line.map((item) => item.text.trim()).filter((item) => item !== "").join(" "));
  }
  const aligned = [...slots.values()].filter((count) => count >= 3).length;
  if (aligned >= 3) layout = true;
  return { text: rendered.join("\n").trim(), layout };
}

function splitPage(page: number, text: string) {
  const chunks: string[] = [];
  let rest = text.trim();
  while (rest.length > TUTOR_MAX_SECTION_CHARS) {
    let cut = rest.lastIndexOf("\n", TUTOR_MAX_SECTION_CHARS);
    if (cut < Math.floor(TUTOR_MAX_SECTION_CHARS / 2)) cut = TUTOR_MAX_SECTION_CHARS;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks.map((bodyText, index) => ({
    sectionLabel: chunks.length === 1 ? `PDF page ${page}` : `PDF page ${page} part ${index + 1}`,
    pageStart: page,
    pageEnd: page,
    bodyText,
  }));
}

export function sectionsFromPdfPages(pages: readonly { page: number; text: string; layout: boolean }[]): TutorPdfSuccess | { ok: false; code: "too_long" | "scanned" } {
  if (pages.every((page) => page.text.trim() === "")) return { ok: false, code: "scanned" };
  const sections: ExtractedTutorSection[] = [];
  const notes: string[] = [];
  if (pages.some((page) => page.layout)) notes.push("layout");
  for (const page of pages) {
    if (page.text.trim() === "") {
      notes.push(`empty:${page.page}`);
      continue;
    }
    sections.push(...splitPage(page.page, page.text));
    if (sections.length > TUTOR_MAX_SECTIONS) return { ok: false, code: "too_long" };
  }
  if (sections.length < 1) return { ok: false, code: "scanned" };
  const text = formatTutorPdfExtraction(sections);
  if (text.length > TUTOR_MAX_EXTRACTION_CHARS) return { ok: false, code: "too_long" };
  return { ok: true, text, sections, notes };
}

/** Maps pdf.js / packaging failures. Missing worker or fonts are configuration, not bad documents. */
export function classifyTutorPdfProblem(error: unknown): TutorPdfProblem {
  const name = error && typeof error === "object" && "name" in error ? String(error.name) : "";
  const message = error && typeof error === "object" && "message" in error ? String(error.message) : String(error ?? "");
  if (name === "PasswordException") return "encrypted";
  if (name === "InvalidPDFException") return "malformed";
  if (
    name === "TutorPdfConfigurationError"
    || /standard fonts? are not available/i.test(message)
    || /pdfjs-dist legacy worker is not available/i.test(message)
    || /Setting up fake worker failed/i.test(message)
    || /Cannot find module.*pdf\.worker\.mjs/i.test(message)
    || /ERR_MODULE_NOT_FOUND.*pdf\.worker/i.test(message)
    || /standardFontDataUrl|LiberationSans|Foxit(?:Fixed|Serif|Symbol|Dingbats)/i.test(message)
    || /ENOENT.*(?:standard_fonts|LiberationSans|Foxit|pdf\.worker)/i.test(message)
  ) {
    return "configuration";
  }
  return "unsupported";
}

function pdfErrorCode(error: unknown): TutorPdfProblem {
  return classifyTutorPdfProblem(error);
}

function reportPdfFailure(stage: string, error: unknown, code: TutorPdfProblem, extra?: Record<string, unknown>) {
  const name = error && typeof error === "object" && "name" in error ? String(error.name) : "";
  const message = error && typeof error === "object" && "message" in error ? String(error.message) : String(error ?? "");
  const tried = error && typeof error === "object" && "tried" in error && Array.isArray((error as { tried?: unknown }).tried)
    ? (error as { tried: unknown[] }).tried.map(String)
    : undefined;
  logPdfDiagnostic({
    stage,
    code,
    name: name || null,
    message: message.slice(0, 500),
    cwd: process.cwd(),
    tried,
    ...extra,
  });
}

function aborted(signal: AbortSignal) {
  const pending = new Promise<never>((_, reject) => {
    const fail = () => reject(Object.assign(new Error("timeout"), { name: "AbortError" }));
    if (signal.aborted) fail();
    else signal.addEventListener("abort", fail, { once: true });
  });
  pending.catch(() => undefined);
  return pending;
}

/** Stops the work when the deadline passes. The signal abort is what cancels the read. */
export async function finishWithin<T>(deadlineMs: number, run: (signal: AbortSignal) => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; code: "timeout" }> {
  if (deadlineMs <= 0) return { ok: false, code: "timeout" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deadlineMs);
  try {
    return { ok: true, value: await Promise.race([run(controller.signal), aborted(controller.signal)]) };
  } catch (error) {
    if (controller.signal.aborted || (error && typeof error === "object" && "name" in error && error.name === "AbortError")) {
      return { ok: false, code: "timeout" };
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function loadPdf(bytes: Uint8Array, deadlineMs: number) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs") as {
    getDocument: (input: Record<string, unknown>) => PdfLoadingTask;
    GlobalWorkerOptions: { workerSrc: string };
  };
  const standardFonts = tutorPdfStandardFontDataUrl();
  // Point at the installed sibling worker so NFT/host packaging cannot rely on "./pdf.worker.mjs".
  pdfjs.GlobalWorkerOptions.workerSrc = tutorPdfWorkerSrc();
  const task = pdfjs.getDocument({
    data: bytes,
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    useWorkerFetch: false,
    isOffscreenCanvasSupported: false,
    stopAtErrors: true,
    standardFontDataUrl: standardFonts,
    verbosity: 0,
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const document = await Promise.race([
      task.promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error("timeout"), { name: "TutorPdfTimeout" })), deadlineMs);
      }),
    ]);
    return { document, task };
  } catch (error) {
    await task.destroy().catch(() => undefined);
    if (error && typeof error === "object" && "name" in error && error.name === "TutorPdfTimeout") {
      return { timeout: true as const };
    }
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Counts pages without extracting them. A curriculum file may be longer than one import range. */
export async function inspectTutorPdf(bytes: Uint8Array, options?: {
  deadlineMs?: number;
  maxPages?: number;
}): Promise<{ ok: true; pageCount: number } | { ok: false; code: TutorPdfProblem }> {
  const deadlineMs = options?.deadlineMs ?? TUTOR_PDF_EXTRACT_MS;
  const maxPages = options?.maxPages ?? TUTOR_MAX_CURRICULUM_PAGES;
  if (deadlineMs <= 0) return { ok: false, code: "timeout" };
  const data = new Uint8Array(bytes.byteLength);
  data.set(bytes);
  if (data.length < 5 || Buffer.from(data.subarray(0, 5)).toString("latin1") !== "%PDF-") return { ok: false, code: "malformed" };
  if (/\/Encrypt\s+\d+\s+\d+\s+R/.test(Buffer.from(data).toString("latin1"))) return { ok: false, code: "encrypted" };
  let loaded: Awaited<ReturnType<typeof loadPdf>>;
  try {
    loaded = await loadPdf(data, deadlineMs);
  } catch (error) {
    const code = pdfErrorCode(error);
    reportPdfFailure("inspect", error, code, { bytes: data.byteLength });
    return { ok: false, code };
  }
  if ("timeout" in loaded) return { ok: false, code: "timeout" };
  try {
    if (loaded.document.numPages < 1) return { ok: false, code: "malformed" };
    if (loaded.document.numPages > maxPages) return { ok: false, code: "too_many_pages" };
    return { ok: true, pageCount: loaded.document.numPages };
  } finally {
    await loaded.document.destroy().catch(() => undefined);
    await loaded.task.destroy().catch(() => undefined);
  }
}

/**
 * Reads selectable PDF text on the server.
 * It does not run embedded scripts, call a model, or invent a printed page number.
 * A page window keeps the PDF's own page positions.
 */
export async function extractTutorPdf(bytes: Uint8Array, options?: {
  deadlineMs?: number;
  pageStart?: number;
  pageEnd?: number;
  readPage?: (page: number, signal: AbortSignal) => Promise<PdfTextItem[]>;
}): Promise<TutorPdfSuccess | { ok: false; code: TutorPdfProblem }> {
  const deadlineMs = options?.deadlineMs ?? TUTOR_PDF_EXTRACT_MS;
  if (deadlineMs <= 0) return { ok: false, code: "timeout" };
  const data = new Uint8Array(bytes.byteLength);
  data.set(bytes);
  if (data.length < 5 || Buffer.from(data.subarray(0, 5)).toString("latin1") !== "%PDF-") return { ok: false, code: "malformed" };
  if (/\/Encrypt\s+\d+\s+\d+\s+R/.test(Buffer.from(data).toString("latin1"))) return { ok: false, code: "encrypted" };

  const started = Date.now();
  let loaded: Awaited<ReturnType<typeof loadPdf>>;
  try {
    loaded = await loadPdf(data, deadlineMs);
  } catch (error) {
    const code = pdfErrorCode(error);
    reportPdfFailure("load", error, code, { bytes: data.byteLength });
    return { ok: false, code };
  }
  if ("timeout" in loaded) return { ok: false, code: "timeout" };
  const { document, task } = loaded;
  try {
    if (document.numPages < 1) return { ok: false, code: "malformed" };
    const ranged = options?.pageStart !== undefined || options?.pageEnd !== undefined;
    const pageStart = options?.pageStart ?? 1;
    const pageEnd = options?.pageEnd ?? document.numPages;
    if (!Number.isInteger(pageStart) || !Number.isInteger(pageEnd) || pageStart < 1 || pageEnd < pageStart || pageEnd > document.numPages || pageEnd - pageStart + 1 > TUTOR_MAX_PDF_PAGES) {
      return { ok: false, code: ranged ? "range" : "too_many_pages" };
    }
    if (!ranged && document.numPages > TUTOR_MAX_PDF_PAGES) return { ok: false, code: "too_many_pages" };
    const bounded = await finishWithin(deadlineMs - (Date.now() - started), async (signal) => {
      const pages: { page: number; text: string; layout: boolean }[] = [];
      let seen = 0;
      for (let page = pageStart; page <= pageEnd; page += 1) {
        const content = options?.readPage
          ? { items: await Promise.race([options.readPage(page, signal), aborted(signal)]) }
          : await Promise.race([(await document.getPage(page)).getTextContent(), aborted(signal)]);
        seen += content.items.length;
        if (seen > TUTOR_MAX_PDF_TEXT_ITEMS) throw Object.assign(new Error("too_long"), { name: "TutorPdfTooLong" });
        const items: PositionedText[] = [];
        for (const item of content.items) {
          if (!item || typeof item.str !== "string" || !Array.isArray(item.transform)) continue;
          items.push({ text: item.str, x: Number(item.transform[4] ?? 0), y: Number(item.transform[5] ?? 0) });
        }
        const assembled = assemblePdfPage(items);
        pages.push({ page, text: assembled.text, layout: assembled.layout });
      }
      return pages;
    });
    if (!bounded.ok) return bounded;
    return sectionsFromPdfPages(bounded.value);
  } catch (error) {
    if (error && typeof error === "object" && "name" in error && error.name === "TutorPdfTooLong") return { ok: false, code: "too_long" };
    const code = pdfErrorCode(error);
    reportPdfFailure("extract", error, code, { bytes: data.byteLength, pages: document.numPages });
    return { ok: false, code };
  } finally {
    await document.destroy().catch(() => undefined);
    await task.destroy().catch(() => undefined);
  }
}
