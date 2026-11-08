import { createHash } from "node:crypto";
import { createRequire } from "node:module";

import { TUTOR_MAX_CURRICULUM_PAGES } from "./limits.ts";
import { tutorPdfStandardFontDataUrl } from "./pdf-standard-fonts.ts";
import { tutorPdfWorkerSrc } from "./pdf-worker.ts";

const require = createRequire(import.meta.url);

export type TutorPdfLocation = {
  kind: "none" | "bytes" | "object";
  rangeStart: number | null;
  rangeEnd: number | null;
  pageCount: number | null;
};

/** Says whether one requested page may be rendered. It does not read a file. */
export function tutorPdfPageDecision(location: TutorPdfLocation, page: number): "ok" | "missing" | "outside" {
  if (location.kind === "none") return "missing";
  if (!Number.isInteger(page) || page < 1 || page > TUTOR_MAX_CURRICULUM_PAGES) return "outside";
  if (location.pageCount !== null && page > location.pageCount) return "outside";
  if (location.rangeStart !== null || location.rangeEnd !== null) {
    if (location.rangeStart === null || location.rangeEnd === null || page < location.rangeStart || page > location.rangeEnd) return "outside";
  }
  return "ok";
}

type PdfPage = {
  getViewport: (input: { scale: number }) => { width: number; height: number };
  render: (input: { canvasContext: unknown; viewport: { width: number; height: number } }) => { promise: Promise<void> };
  cleanup: () => void;
};

type PdfDocument = {
  numPages: number;
  getPage: (page: number) => Promise<PdfPage>;
  destroy: () => Promise<void>;
};

const pngCache = new Map<string, Buffer>();

/** Renders one PDF page to a PNG. The result is the picture, not the retrieval text. */
export async function renderTutorPdfPage(bytes: Uint8Array, pageNumber: number): Promise<Buffer | null> {
  if (!Number.isInteger(pageNumber) || pageNumber < 1) return null;
  const key = `${pageNumber}:${createHash("sha256").update(bytes).digest("hex")}`;
  const cached = pngCache.get(key);
  if (cached) return cached;
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs") as unknown as {
    getDocument: (input: Record<string, unknown>) => { promise: Promise<PdfDocument>; destroy: () => Promise<void> };
    GlobalWorkerOptions: { workerSrc: string };
  };
  const { createCanvas } = require("@napi-rs/canvas") as {
    createCanvas: (width: number, height: number) => {
      width: number;
      height: number;
      getContext: (kind: "2d") => { fillStyle: string; fillRect: (x: number, y: number, width: number, height: number) => void };
      toBuffer: (type: "image/png") => Buffer;
    };
  };
  const standardFonts = tutorPdfStandardFontDataUrl();
  pdfjs.GlobalWorkerOptions.workerSrc = tutorPdfWorkerSrc();
  const data = new Uint8Array(bytes.byteLength);
  data.set(bytes);
  const task = pdfjs.getDocument({
    data,
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    useWorkerFetch: false,
    isOffscreenCanvasSupported: false,
    standardFontDataUrl: standardFonts,
    verbosity: 0,
  });
  let document: PdfDocument | null = null;
  try {
    document = await task.promise;
    if (pageNumber > document.numPages) return null;
    const page = await document.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 1.3 });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const context = canvas.getContext("2d");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: context, viewport }).promise;
    page.cleanup();
    const png = canvas.toBuffer("image/png");
    if (pngCache.size >= 48) pngCache.delete(pngCache.keys().next().value ?? "");
    pngCache.set(key, png);
    return png;
  } catch {
    return null;
  } finally {
    await document?.destroy().catch(() => undefined);
    await task.destroy().catch(() => undefined);
  }
}
