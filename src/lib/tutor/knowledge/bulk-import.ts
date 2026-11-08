import { TUTOR_BULK_IMPORT_CONCURRENCY, TUTOR_MAX_CURRICULUM_BYTES, TUTOR_MAX_ORIGINAL_BYTES, TUTOR_MAX_PDF_PAGES } from "./limits.ts";
import type { TutorImportSuggestion } from "./import-suggest.ts";

export type TutorBulkImportItemStatus =
  | "queued"
  | "hashing"
  | "uploading"
  | "extracting"
  | "staged"
  | "duplicate"
  | "incomplete"
  | "failed"
  | "cancelled";

export type TutorBulkImportFailureCode =
  | "invalid"
  | "forbidden"
  | "unavailable"
  | "encrypted"
  | "scanned"
  | "malformed"
  | "too_large"
  | "too_many_pages"
  | "too_long"
  | "timeout"
  | "unsupported"
  | "configuration"
  | "curriculum_too_large"
  | "curriculum_too_many_pages"
  | "duplicate"
  | "busy"
  | "generic";

export type TutorBulkImportItem = {
  localId: string;
  filename: string;
  byteSize: number;
  contentSha256: string | null;
  pageCount: number | null;
  status: TutorBulkImportItemStatus;
  progress: number;
  errorCode: TutorBulkImportFailureCode | null;
  originalId: string | null;
  curriculumFileId: string | null;
  sourceId: string | null;
  extractedPageStart: number | null;
  extractedPageEnd: number | null;
  pendingPageStart: number | null;
  pendingPageEnd: number | null;
  suggestion: TutorImportSuggestion | null;
  metadataConfirmed: boolean;
  identicalReuse: boolean;
};

export function tutorBulkImportPath(byteSize: number): "original" | "curriculum" | "too_large" | "too_small_non_pdf" {
  if (byteSize < 1) return "too_small_non_pdf";
  if (byteSize <= TUTOR_MAX_ORIGINAL_BYTES) return "original";
  if (byteSize <= TUTOR_MAX_CURRICULUM_BYTES) return "curriculum";
  return "too_large";
}

export function classifyTutorBulkDuplicate(input: {
  contentSha256: string;
  existingSha256: string | null;
  existingOriginalId: string | null;
  existingCurriculumFileId: string | null;
}) {
  if (!input.existingSha256 || input.existingSha256 !== input.contentSha256) {
    return { kind: "new" as const };
  }
  return {
    kind: "identical" as const,
    originalId: input.existingOriginalId,
    curriculumFileId: input.existingCurriculumFileId,
  };
}

/** Pending pages after a bounded first extraction window. */
export function tutorBulkPendingRange(pageCount: number, extractedEnd: number) {
  if (!Number.isInteger(pageCount) || pageCount < 1) return null;
  if (extractedEnd >= pageCount) return null;
  const start = Math.max(extractedEnd + 1, 1);
  const end = Math.min(start + TUTOR_MAX_PDF_PAGES - 1, pageCount);
  return { start, end };
}

export function createTutorBulkImportItem(input: {
  localId: string;
  filename: string;
  byteSize: number;
}): TutorBulkImportItem {
  return {
    localId: input.localId,
    filename: input.filename,
    byteSize: input.byteSize,
    contentSha256: null,
    pageCount: null,
    status: "queued",
    progress: 0,
    errorCode: null,
    originalId: null,
    curriculumFileId: null,
    sourceId: null,
    extractedPageStart: null,
    extractedPageEnd: null,
    pendingPageStart: null,
    pendingPageEnd: null,
    suggestion: null,
    metadataConfirmed: false,
    identicalReuse: false,
  };
}

export function tutorBulkImportEligibleFiles(files: readonly File[]) {
  return files.filter((file) => /\.pdf$/i.test(file.name));
}

/** Runs async work over items with a fixed concurrency. One failure does not stop the rest. */
export async function runTutorBulkImportQueue<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>,
  options?: { isCancelled?: (item: T, index: number) => boolean },
) {
  const limit = Math.max(1, Math.min(concurrency, TUTOR_BULK_IMPORT_CONCURRENCY, items.length || 1));
  let next = 0;
  async function pump() {
    while (next < items.length) {
      const index = next;
      next += 1;
      const item = items[index];
      if (options?.isCancelled?.(item, index)) continue;
      await worker(item, index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => pump()));
}

export function summarizeTutorBulkImport(items: readonly TutorBulkImportItem[]) {
  const counts = {
    total: items.length,
    queued: 0,
    active: 0,
    staged: 0,
    duplicate: 0,
    incomplete: 0,
    failed: 0,
    cancelled: 0,
  };
  for (const item of items) {
    if (item.status === "queued") counts.queued += 1;
    else if (item.status === "hashing" || item.status === "uploading" || item.status === "extracting") counts.active += 1;
    else if (item.status === "staged") counts.staged += 1;
    else if (item.status === "duplicate") counts.duplicate += 1;
    else if (item.status === "incomplete") counts.incomplete += 1;
    else if (item.status === "failed") counts.failed += 1;
    else if (item.status === "cancelled") counts.cancelled += 1;
  }
  return counts;
}

const STORAGE_KEY_PREFIX = "tutor-bulk-import-v2";

export type TutorBulkImportPersisted = {
  items: Array<{
    localId: string;
    filename: string;
    byteSize: number;
    contentSha256: string | null;
    pageCount: number | null;
    status: TutorBulkImportItemStatus;
    originalId: string | null;
    curriculumFileId: string | null;
    sourceId: string | null;
    extractedPageStart: number | null;
    extractedPageEnd: number | null;
    pendingPageStart: number | null;
    pendingPageEnd: number | null;
    identicalReuse: boolean;
    metadataConfirmed: boolean;
  }>;
};

export function persistTutorBulkImport(items: readonly TutorBulkImportItem[]): TutorBulkImportPersisted {
  return {
    items: items
      .filter((item) => item.contentSha256 || item.originalId || item.curriculumFileId)
      .map((item) => ({
        localId: item.localId,
        filename: item.filename,
        byteSize: item.byteSize,
        contentSha256: item.contentSha256,
        pageCount: item.pageCount,
        status: item.status === "hashing" || item.status === "uploading" || item.status === "extracting" || item.status === "queued"
          ? item.originalId || item.curriculumFileId
            ? item.pendingPageStart
              ? "incomplete"
              : "staged"
            : "cancelled"
          : item.status,
        originalId: item.originalId,
        curriculumFileId: item.curriculumFileId,
        sourceId: item.sourceId,
        extractedPageStart: item.extractedPageStart,
        extractedPageEnd: item.extractedPageEnd,
        pendingPageStart: item.pendingPageStart,
        pendingPageEnd: item.pendingPageEnd,
        identicalReuse: item.identicalReuse,
        metadataConfirmed: item.metadataConfirmed,
      })),
  };
}

export function readPersistedTutorBulkImport(raw: string | null): TutorBulkImportPersisted | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as TutorBulkImportPersisted;
    if (!parsed || !Array.isArray(parsed.items)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Queue persistence is scoped to the signed-in admin and the active Supabase project. */
export function tutorBulkImportStorageKey(input: { adminUserId: string; environmentHost: string }) {
  const admin = input.adminUserId.trim().toLowerCase();
  const host = input.environmentHost.trim().toLowerCase();
  if (!admin || !host) return `${STORAGE_KEY_PREFIX}:unscoped`;
  return `${STORAGE_KEY_PREFIX}:${host}:${admin}`;
}

export function parseIncompleteExtractionNote(notes: readonly string[] | null | undefined) {
  const incomplete = (notes ?? []).find((note) => /^incomplete:[1-9]\d{0,3}-[1-9]\d{0,3}$/.test(note));
  if (!incomplete) return null;
  const [, range] = incomplete.split(":");
  const [startRaw, endRaw] = range.split("-");
  const start = Number(startRaw);
  const end = Number(endRaw);
  if (!Number.isInteger(start) || !Number.isInteger(end) || end < start) return null;
  return { start, end };
}
