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
  /** Local workspace flag after a successful approve in this session/history. Not a server delete marker. */
  approved: boolean;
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
    approved: false,
  };
}

/** Stable key for dismiss persistence so cleared rows do not reappear after refresh. */
export function tutorBulkImportDismissKey(item: Pick<TutorBulkImportItem, "contentSha256" | "originalId" | "curriculumFileId" | "localId">) {
  if (item.contentSha256) return `sha:${item.contentSha256}`;
  if (item.originalId) return `original:${item.originalId}`;
  if (item.curriculumFileId) return `curriculum:${item.curriculumFileId}`;
  return `local:${item.localId}`;
}

export function tutorBulkImportIsActive(item: Pick<TutorBulkImportItem, "status">) {
  return item.status === "queued" || item.status === "hashing" || item.status === "uploading" || item.status === "extracting";
}

/** Finished workspace rows that may be cleared locally without deleting server content. */
export function tutorBulkImportIsClearable(item: Pick<TutorBulkImportItem, "status" | "approved" | "metadataConfirmed">) {
  if (tutorBulkImportIsActive(item)) return false;
  if (item.status === "failed" || item.status === "incomplete" || item.status === "cancelled") return false;
  return item.approved || item.status === "staged" || item.status === "duplicate";
}

type TutorBulkCoverageItem = Pick<
  TutorBulkImportItem,
  "status" | "progress" | "pageCount" | "extractedPageStart" | "extractedPageEnd" | "pendingPageStart" | "pendingPageEnd" | "originalId" | "curriculumFileId"
>;

function claimedIncomplete(item: Pick<TutorBulkImportItem, "status" | "pendingPageStart">) {
  return item.status === "incomplete" || item.pendingPageStart != null;
}

function verifiedPageCounts(pageCount: number | null, extractedEnd: number | null) {
  return typeof pageCount === "number"
    && Number.isInteger(pageCount)
    && pageCount > 0
    && typeof extractedEnd === "number"
    && Number.isInteger(extractedEnd)
    && extractedEnd > 0;
}

export function tutorBulkImportExtractionCoverage(item: TutorBulkCoverageItem) {
  const total = item.pageCount;
  const extractedEnd = item.extractedPageEnd;
  const extractedStart = item.extractedPageStart ?? 1;
  const uploaded = Boolean(item.originalId || item.curriculumFileId)
    || item.status === "staged"
    || item.status === "incomplete"
    || item.status === "duplicate"
    || (item.status === "extracting" && item.progress >= 100);

  if (item.status === "hashing" || item.status === "uploading" || (item.status === "extracting" && !extractedEnd)) {
    return {
      phase: "upload" as const,
      uploadProgress: item.progress,
      extractedPages: null as number | null,
      totalPages: total,
      remainingPages: null as number | null,
      nextStart: item.pendingPageStart,
      nextEnd: item.pendingPageEnd,
      uploaded: false,
    };
  }

  if (verifiedPageCounts(total, extractedEnd) && total != null && extractedEnd != null) {
    const remaining = Math.max(total - extractedEnd, 0);
    return {
      phase: remaining > 0 ? "partial" as const : "complete" as const,
      uploadProgress: 100,
      extractedPages: extractedEnd,
      extractedStart,
      totalPages: total,
      remainingPages: remaining,
      nextStart: item.pendingPageStart,
      nextEnd: item.pendingPageEnd,
      uploaded: true,
    };
  }

  // A status flag without page counts must not be reported as extraction complete.
  if (claimedIncomplete(item)) {
    return {
      phase: "unverified" as const,
      uploadProgress: uploaded ? 100 : item.progress,
      extractedPages: extractedEnd,
      extractedStart,
      totalPages: total,
      remainingPages: null as number | null,
      nextStart: item.pendingPageStart,
      nextEnd: item.pendingPageEnd,
      uploaded,
    };
  }

  return {
    phase: uploaded ? "complete" as const : "upload" as const,
    uploadProgress: uploaded ? 100 : item.progress,
    extractedPages: extractedEnd,
    extractedStart,
    totalPages: total,
    remainingPages: null as number | null,
    nextStart: item.pendingPageStart,
    nextEnd: item.pendingPageEnd,
    uploaded,
  };
}

/** Partial means validated remaining pages. Unverified means the incomplete claim cannot be checked. */
export function tutorBulkImportExtractionAttention(item: TutorBulkCoverageItem): "partial" | "unverified" | null {
  const coverage = tutorBulkImportExtractionCoverage(item);
  if (coverage.phase === "partial" && (coverage.remainingPages ?? 0) > 0) return "partial";
  if (coverage.phase === "unverified") return "unverified";
  return null;
}

/** Href target only when a stored file still has validated pages left. */
export function tutorBulkImportContinueTarget(item: TutorBulkCoverageItem): "curriculum" | "original" | null {
  if (tutorBulkImportExtractionAttention(item) !== "partial") return null;
  if (item.curriculumFileId) return "curriculum";
  if (item.originalId) return "original";
  return null;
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
    else if (item.status === "incomplete") {
      const coverage = tutorBulkImportExtractionCoverage(item);
      if (coverage.phase === "complete") counts.staged += 1;
      else counts.incomplete += 1;
    }
    else if (item.status === "failed") counts.failed += 1;
    else if (item.status === "cancelled") counts.cancelled += 1;
  }
  return counts;
}

const STORAGE_KEY_PREFIX = "tutor-bulk-import-v5";

export type TutorBulkImportPersistedReview = {
  documentTitle: string;
  subjectId: string;
  countryCode: string;
  curriculumCode: string;
  levelCode: string;
  languageCode: string;
  resourceKind: string;
  provenanceLabel: string;
  provenanceNote: string;
  subjectMapping: string;
  suggestedSubjectLabel: string;
  kindConfidence: string;
  confirmed: boolean;
  savedRevision: string | null;
};

export type TutorBulkImportPersistedItem = {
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
  identicalReuse: boolean;
  metadataConfirmed: boolean;
  approved: boolean;
};

export type TutorBulkImportPersisted = {
  version: 5;
  items: TutorBulkImportPersistedItem[];
  reviews: Record<string, TutorBulkImportPersistedReview>;
  /** Dismissed keys (sha/original/curriculum/local). Cleared locally only — server content remains. */
  dismissedKeys: string[];
  tab?: "queue" | "review" | "completed";
  reviewSearch?: string;
  reviewSubject?: string;
  reviewStatus?: "all" | "ready" | "attention" | "incomplete";
};

const TERMINAL_PERSIST_STATUSES = new Set<TutorBulkImportItemStatus>([
  "queued",
  "staged",
  "duplicate",
  "incomplete",
  "failed",
  "cancelled",
]);

/**
 * In-progress rows keep stable ids. A reserved curriculum upload without an original
 * stays failed (resumeable) so refresh never invents a staged draft.
 */
export function normalizeTutorBulkImportPersistStatus(item: TutorBulkImportItem): TutorBulkImportItemStatus {
  if (item.status === "hashing" || item.status === "uploading" || item.status === "extracting") {
    if (item.originalId) {
      return item.pendingPageStart ? "incomplete" : item.identicalReuse ? "duplicate" : "staged";
    }
    return "failed";
  }
  return item.status;
}

export function persistTutorBulkImport(
  items: readonly TutorBulkImportItem[],
  dismissedKeys: readonly string[] = [],
  reviews: Record<string, TutorBulkImportPersistedReview> = {},
  ui?: Pick<TutorBulkImportPersisted, "tab" | "reviewSearch" | "reviewSubject" | "reviewStatus">,
): TutorBulkImportPersisted {
  const keptIds = new Set(items.map((item) => item.localId));
  const nextReviews: Record<string, TutorBulkImportPersistedReview> = {};
  for (const [localId, review] of Object.entries(reviews)) {
    if (!keptIds.has(localId) || !review) continue;
    nextReviews[localId] = review;
  }
  return {
    version: 5,
    dismissedKeys: [...new Set(dismissedKeys.filter(Boolean))],
    reviews: nextReviews,
    tab: ui?.tab,
    reviewSearch: ui?.reviewSearch,
    reviewSubject: ui?.reviewSubject,
    reviewStatus: ui?.reviewStatus,
    items: items
      .map((item) => {
        const status = normalizeTutorBulkImportPersistStatus(item);
        if (!TERMINAL_PERSIST_STATUSES.has(status)) return null;
        return {
          localId: item.localId,
          filename: item.filename,
          byteSize: item.byteSize,
          contentSha256: item.contentSha256,
          pageCount: item.pageCount,
          status,
          progress: status === "failed" || status === "queued" || status === "cancelled" ? item.progress : 100,
          errorCode: status === "failed"
            ? item.errorCode ?? (
              item.status === "hashing" || item.status === "uploading" || item.status === "extracting"
                ? "generic"
                : null
            )
            : null,
          originalId: item.originalId,
          curriculumFileId: item.curriculumFileId,
          sourceId: item.sourceId,
          extractedPageStart: item.extractedPageStart,
          extractedPageEnd: item.extractedPageEnd,
          pendingPageStart: item.pendingPageStart,
          pendingPageEnd: item.pendingPageEnd,
          identicalReuse: item.identicalReuse,
          metadataConfirmed: item.metadataConfirmed,
          approved: item.approved === true,
        } satisfies TutorBulkImportPersistedItem;
      })
      .filter((item): item is TutorBulkImportPersistedItem => item !== null),
  };
}

function readPersistedReview(value: unknown): TutorBulkImportPersistedReview | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  return {
    documentTitle: typeof row.documentTitle === "string" ? row.documentTitle : "",
    subjectId: typeof row.subjectId === "string" ? row.subjectId : "",
    countryCode: typeof row.countryCode === "string" ? row.countryCode : "",
    curriculumCode: typeof row.curriculumCode === "string" ? row.curriculumCode : "",
    levelCode: typeof row.levelCode === "string" ? row.levelCode : "",
    languageCode: typeof row.languageCode === "string" ? row.languageCode : "",
    resourceKind: typeof row.resourceKind === "string" ? row.resourceKind : "",
    provenanceLabel: typeof row.provenanceLabel === "string" ? row.provenanceLabel : "",
    provenanceNote: typeof row.provenanceNote === "string" ? row.provenanceNote : "",
    subjectMapping: typeof row.subjectMapping === "string" ? row.subjectMapping : "",
    suggestedSubjectLabel: typeof row.suggestedSubjectLabel === "string" ? row.suggestedSubjectLabel : "",
    kindConfidence: typeof row.kindConfidence === "string" ? row.kindConfidence : "",
    confirmed: row.confirmed === true,
    savedRevision: typeof row.savedRevision === "string" ? row.savedRevision : null,
  };
}

export function readPersistedTutorBulkImport(raw: string | null): TutorBulkImportPersisted | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as TutorBulkImportPersisted & { version?: number; dismissedKeys?: unknown; reviews?: unknown };
    if (!parsed || !Array.isArray(parsed.items)) return null;
    const dismissedKeys = Array.isArray(parsed.dismissedKeys)
      ? parsed.dismissedKeys.filter((key): key is string => typeof key === "string" && key.length > 0)
      : [];
    const reviews: Record<string, TutorBulkImportPersistedReview> = {};
    if (parsed.reviews && typeof parsed.reviews === "object") {
      for (const [localId, value] of Object.entries(parsed.reviews as Record<string, unknown>)) {
        const review = readPersistedReview(value);
        if (review) reviews[localId] = review;
      }
    }
    return {
      version: 5,
      dismissedKeys,
      reviews,
      tab: parsed.tab === "queue" || parsed.tab === "review" || parsed.tab === "completed" ? parsed.tab : undefined,
      reviewSearch: typeof parsed.reviewSearch === "string" ? parsed.reviewSearch : undefined,
      reviewSubject: typeof parsed.reviewSubject === "string" ? parsed.reviewSubject : undefined,
      reviewStatus: parsed.reviewStatus === "all" || parsed.reviewStatus === "ready" || parsed.reviewStatus === "attention" || parsed.reviewStatus === "incomplete"
        ? parsed.reviewStatus
        : undefined,
      items: parsed.items.map((row) => ({
        localId: String(row.localId ?? ""),
        filename: String(row.filename ?? ""),
        byteSize: Number(row.byteSize) || 0,
        contentSha256: typeof row.contentSha256 === "string" ? row.contentSha256 : null,
        pageCount: typeof row.pageCount === "number" ? row.pageCount : null,
        status: row.status,
        progress: typeof row.progress === "number" ? row.progress : row.status === "failed" || row.status === "queued" ? 0 : 100,
        errorCode: typeof row.errorCode === "string" ? row.errorCode as TutorBulkImportFailureCode : null,
        originalId: typeof row.originalId === "string" ? row.originalId : null,
        curriculumFileId: typeof row.curriculumFileId === "string" ? row.curriculumFileId : null,
        sourceId: typeof row.sourceId === "string" ? row.sourceId : null,
        extractedPageStart: typeof row.extractedPageStart === "number" ? row.extractedPageStart : null,
        extractedPageEnd: typeof row.extractedPageEnd === "number" ? row.extractedPageEnd : null,
        pendingPageStart: typeof row.pendingPageStart === "number" ? row.pendingPageStart : null,
        pendingPageEnd: typeof row.pendingPageEnd === "number" ? row.pendingPageEnd : null,
        identicalReuse: row.identicalReuse === true,
        metadataConfirmed: row.metadataConfirmed === true,
        approved: row.approved === true,
      })).filter((row) => {
        if (!row.localId || !row.filename) return false;
        const key = tutorBulkImportDismissKey(row);
        return !dismissedKeys.includes(key);
      }),
    };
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

export function tutorBulkImportNeedsFileReselect(item: Pick<TutorBulkImportItem, "status" | "originalId" | "curriculumFileId" | "identicalReuse">, hasFile: boolean) {
  if (hasFile) return false;
  if (item.identicalReuse && (item.originalId || item.curriculumFileId)) return false;
  return item.status === "queued" || item.status === "failed";
}

export function tutorBulkImportRetryEligible(item: Pick<TutorBulkImportItem, "status">, hasFile: boolean) {
  return item.status === "failed" && hasFile;
}

export function fileMatchesTutorBulkImportItem(file: File, item: Pick<TutorBulkImportItem, "filename" | "byteSize" | "contentSha256">, contentSha256?: string | null) {
  if (file.name !== item.filename || file.size !== item.byteSize) return false;
  if (!item.contentSha256 || !contentSha256) return true;
  return item.contentSha256 === contentSha256;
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

export function hydrateTutorBulkImportItem(
  row: TutorBulkImportPersistedItem,
  options?: {
    server?: {
      contentSha256?: string | null;
      originalId?: string | null;
      curriculumFileId?: string | null;
      sourceId?: string | null;
      pageCount?: number | null;
      rangeStart?: number | null;
      rangeEnd?: number | null;
      extractionNotes?: string[] | null;
      documentStatus?: string | null;
      hasDraft?: boolean;
      hasApproved?: boolean;
      pendingUnlinked?: boolean;
    } | null;
  },
): TutorBulkImportItem {
  const item = createTutorBulkImportItem({ localId: row.localId, filename: row.filename, byteSize: row.byteSize });
  const server = options?.server;
  const incomplete = server ? parseIncompleteExtractionNote(server.extractionNotes) : null;
  const pending = server?.pageCount && server.rangeEnd
    ? tutorBulkPendingRange(server.pageCount, server.rangeEnd)
    : incomplete && server?.pageCount
      ? tutorBulkPendingRange(server.pageCount, incomplete.start - 1)
      : null;
  const hasServerIds = Boolean((server?.originalId ?? row.originalId) || (server?.curriculumFileId ?? row.curriculumFileId));
  let status = row.status;
  if (server && hasServerIds) {
    status = pending || incomplete ? "incomplete" : row.identicalReuse ? "duplicate" : "staged";
  } else if (status === "hashing" || status === "uploading" || status === "extracting") {
    status = "failed";
  }
  const fullyApproved = server?.documentStatus === "approved"
    && server.hasApproved === true
    && server.hasDraft !== true
    && server.pendingUnlinked !== true;
  return {
    ...item,
    ...row,
    contentSha256: server?.contentSha256 ?? row.contentSha256,
    originalId: server?.originalId ?? row.originalId,
    curriculumFileId: server?.curriculumFileId ?? row.curriculumFileId,
    sourceId: server?.sourceId ?? row.sourceId,
    pageCount: server?.pageCount ?? row.pageCount,
    extractedPageStart: server?.rangeStart ?? row.extractedPageStart,
    extractedPageEnd: server?.rangeEnd ?? row.extractedPageEnd,
    pendingPageStart: pending?.start ?? row.pendingPageStart,
    pendingPageEnd: pending?.end ?? row.pendingPageEnd,
    status,
    progress: status === "failed" || status === "queued" || status === "cancelled" ? row.progress : 100,
    errorCode: status === "failed" ? row.errorCode ?? "generic" : null,
    suggestion: null,
    // Server documentStatus is authoritative; never keep a stale local approved flag
    // when coverage is only partial (e.g. 40 of N pages).
    approved: server ? fullyApproved : row.approved === true,
  };
}
