import { extractTutorPdf, sectionsFromPdfPages, type TutorPdfProblem } from "@/lib/tutor/knowledge/pdf-extract";

export const MAX_IMPORT_PDF_BYTES = 20 * 1024 * 1024;
export const MAX_IMPORT_PDF_PAGES = 400;
export const MAX_IMPORT_PDF_EXTRACT_PAGES = 40;

export type ImportPdfPage = {
  page: number;
  text: string;
  selectable: boolean;
  needsOcr: boolean;
  layoutUncertain: boolean;
};

export type ImportPdfExtraction =
  | {
      status: "ok";
      pages: ImportPdfPage[];
      text: string;
      notes: string[];
      pageCount: number;
    }
  | {
      status: "rejected";
      code: TutorPdfProblem | "file_too_large" | "empty";
      message: string;
      pages?: ImportPdfPage[];
    };

function pdfMagicOk(bytes: Uint8Array) {
  return bytes.byteLength >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
}

/**
 * Extract selectable PDF text for question/answer import review.
 * Empty or image-only pages are flagged for OCR — never treated as blank content.
 * Reuses the Tutor PDF text-layer pipeline without changing Tutor workflows.
 */
export async function extractImportPdf(bytes: Uint8Array): Promise<ImportPdfExtraction> {
  if (bytes.byteLength > MAX_IMPORT_PDF_BYTES) {
    return { status: "rejected", code: "file_too_large", message: "The PDF is larger than 20 MB." };
  }
  if (!pdfMagicOk(bytes)) {
    return { status: "rejected", code: "malformed", message: "The file is not a PDF." };
  }

  const extracted = await extractTutorPdf(bytes, { pageStart: 1, pageEnd: MAX_IMPORT_PDF_EXTRACT_PAGES });
  if (!extracted.ok) {
    return {
      status: "rejected",
      code: extracted.code,
      message: pdfProblemMessage(extracted.code),
    };
  }

  const pages: ImportPdfPage[] = extracted.sections.flatMap((section) => {
    const page = section.pageStart;
    if (page == null) return [];
    const text = section.bodyText.trim();
    const needsOcr = text.length === 0;
    return [{
      page,
      text,
      selectable: !needsOcr,
      needsOcr,
      layoutUncertain: false,
    }];
  });

  // Preserve tutor notes that mark empty pages.
  for (const note of extracted.notes) {
    const empty = /^empty:(\d+)$/i.exec(note.trim());
    if (!empty) continue;
    const page = Number(empty[1]);
    const existing = pages.find((item) => item.page === page);
    if (existing) {
      existing.needsOcr = true;
      existing.selectable = false;
    } else {
      pages.push({ page, text: "", selectable: false, needsOcr: true, layoutUncertain: false });
    }
  }

  pages.sort((a, b) => a.page - b.page);
  if (pages.every((page) => page.needsOcr)) {
    return {
      status: "rejected",
      code: "scanned",
      message: "No selectable text was found. Pages need OCR or manual review.",
      pages,
    };
  }

  const text = pages
    .map((page) =>
      page.needsOcr
        ? `--- page ${page.page} ---\n[Needs OCR or manual review]`
        : `--- page ${page.page} ---\n${page.text}`,
    )
    .join("\n\n");

  return {
    status: "ok",
    pages,
    text,
    notes: [
      ...extracted.notes,
      ...pages.filter((page) => page.needsOcr).map((page) => `needs_ocr:${page.page}`),
    ],
    pageCount: Math.max(extracted.sections.at(-1)?.pageEnd ?? 0, pages.at(-1)?.page ?? 0),
  };
}

export function pdfProblemMessage(code: TutorPdfProblem | "file_too_large" | "empty") {
  switch (code) {
    case "encrypted":
      return "Encrypted PDFs are not accepted.";
    case "scanned":
      return "This PDF looks scanned. Pages need OCR or manual review.";
    case "malformed":
      return "The PDF could not be read.";
    case "too_many_pages":
      return "The PDF has too many pages for one import.";
    case "too_long":
      return "The PDF text is too long for one import.";
    case "timeout":
      return "PDF extraction timed out. Try a smaller file or fewer pages.";
    case "unsupported":
      return "This PDF format is not supported.";
    case "configuration":
      return "PDF extraction is not configured on this server.";
    case "file_too_large":
      return "The PDF is larger than 20 MB.";
    case "empty":
      return "The PDF has no extractable pages.";
    default:
      return "The PDF could not be processed.";
  }
}

/** Exported for tests that feed page text without loading pdf.js. */
export function importPdfFromPageTexts(pages: readonly { page: number; text: string; layout?: boolean }[]) {
  const shaped = sectionsFromPdfPages(
    pages.map((page) => ({ page: page.page, text: page.text, layout: page.layout === true })),
  );
  if (!shaped.ok) {
    return {
      status: "rejected" as const,
      code: shaped.code,
      message: pdfProblemMessage(shaped.code),
    };
  }
  return {
    status: "ok" as const,
    text: shaped.text,
    notes: shaped.notes,
    pages: shaped.sections.map((section) => ({
      page: section.pageStart,
      text: section.bodyText,
      selectable: section.bodyText.trim().length > 0,
      needsOcr: section.bodyText.trim().length === 0,
      layoutUncertain: false,
    })),
  };
}
