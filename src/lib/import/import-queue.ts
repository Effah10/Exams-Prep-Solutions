/** Client-side multi-file import queue helpers (mirrors Tutor bulk concurrency patterns). */

export const IMPORT_QUEUE_CONCURRENCY = 2;
export const MAX_IMPORT_DOCX_BYTES = 10 * 1024 * 1024;
export const MAX_IMPORT_PDF_BYTES = 20 * 1024 * 1024;

export type ImportDocumentRole = "questions" | "answers" | "combined";
export type ImportQueueItemStatus =
  | "queued"
  | "uploading"
  | "extracting"
  | "review"
  | "failed"
  | "cancelled";

export type ImportQueueItem = {
  localId: string;
  filename: string;
  byteSize: number;
  mimeType: string;
  role: ImportDocumentRole;
  status: ImportQueueItemStatus;
  progress: number;
  errorCode: string | null;
  batchId: string | null;
};

export function detectImportFileKind(filename: string, mimeType = "") {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".docx") || mimeType.includes("wordprocessingml")) return "docx" as const;
  if (lower.endsWith(".pdf") || mimeType === "application/pdf") return "pdf" as const;
  return "unsupported" as const;
}

export function importFileWithinLimit(kind: "docx" | "pdf" | "unsupported", byteSize: number) {
  if (kind === "docx") return byteSize > 0 && byteSize <= MAX_IMPORT_DOCX_BYTES;
  if (kind === "pdf") return byteSize > 0 && byteSize <= MAX_IMPORT_PDF_BYTES;
  return false;
}

export function createImportQueueItem(input: {
  localId: string;
  filename: string;
  byteSize: number;
  mimeType?: string;
  role?: ImportDocumentRole;
}): ImportQueueItem {
  return {
    localId: input.localId,
    filename: input.filename,
    byteSize: input.byteSize,
    mimeType: input.mimeType ?? "",
    role: input.role ?? "combined",
    status: "queued",
    progress: 0,
    errorCode: null,
    batchId: null,
  };
}

/** Pick up to `concurrency` queued items without reordering the queue. */
export function takeImportQueueBatch(items: readonly ImportQueueItem[], concurrency = IMPORT_QUEUE_CONCURRENCY) {
  const active = items.filter((item) => item.status === "uploading" || item.status === "extracting").length;
  const slots = Math.max(0, concurrency - active);
  if (slots === 0) return [];
  return items.filter((item) => item.status === "queued").slice(0, slots);
}

export function importQueueProgress(items: readonly ImportQueueItem[]) {
  if (items.length === 0) return 0;
  const sum = items.reduce((total, item) => total + item.progress, 0);
  return Math.round(sum / items.length);
}
