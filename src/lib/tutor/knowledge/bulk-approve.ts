/**
 * Pure helpers for Admin → Tutor sources bulk approval.
 * Server actions still call the existing single-version approve RPC per item.
 */

import type { TutorSourceListItem } from "./desk-parse.ts";

export const TUTOR_BULK_APPROVE_BATCH_SIZE = 5;

export type TutorBulkApproveTarget = {
  sourceId: string;
  versionId: string;
  expectedRevision: string;
  documentTitle: string;
  draftNumber: number | null;
};

export type TutorBulkApproveItemResult =
  | {
      status: "ok";
      sourceId: string;
      versionId: string;
      versionNumber: number;
      contentSha256: string;
    }
  | {
      status: "error";
      sourceId: string;
      versionId: string;
      expectedRevision: string;
      documentTitle: string;
      draftNumber: number | null;
      code: string;
    };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA = /^[a-f0-9]{64}$/;

/** Draft rows with a saved revision id and content hash are eligible for bulk approve. */
export function tutorBulkApproveEligible(item: TutorSourceListItem): boolean {
  if (item.status !== "draft") return false;
  if (item.rowKind === "unused" || item.rowKind === "batch") return false;
  if (!item.sourceId || !UUID.test(item.sourceId)) return false;
  if (!item.draftVersionId || !UUID.test(item.draftVersionId)) return false;
  if (!item.draftSha || !SHA.test(item.draftSha)) return false;
  return true;
}

export function tutorBulkApproveTarget(item: TutorSourceListItem): TutorBulkApproveTarget | null {
  if (!tutorBulkApproveEligible(item)) return null;
  return {
    sourceId: item.sourceId!,
    versionId: item.draftVersionId!,
    expectedRevision: item.draftSha!,
    documentTitle: item.documentTitle?.trim() || item.originalFilename?.trim() || "Untitled source",
    draftNumber: item.draftNumber,
  };
}

export function tutorBulkApproveSelectionKey(target: Pick<TutorBulkApproveTarget, "versionId" | "expectedRevision">) {
  return `${target.versionId}:${target.expectedRevision}`;
}

export function chunkTutorBulkApproveTargets<T>(items: readonly T[], size = TUTOR_BULK_APPROVE_BATCH_SIZE): T[][] {
  const batchSize = Number.isInteger(size) && size > 0 ? size : TUTOR_BULK_APPROVE_BATCH_SIZE;
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += batchSize) {
    chunks.push(items.slice(index, index + batchSize));
  }
  return chunks;
}

export function summarizeTutorBulkApprove(results: readonly TutorBulkApproveItemResult[]) {
  const approved = results.filter((row) => row.status === "ok");
  const failed = results.filter((row): row is Extract<TutorBulkApproveItemResult, { status: "error" }> => row.status === "error");
  return {
    approvedCount: approved.length,
    failedCount: failed.length,
    approved,
    failed,
  };
}

/** Keep only failed selections so retry does not re-submit successes. */
export function tutorBulkApproveRetryTargets(
  failed: readonly Extract<TutorBulkApproveItemResult, { status: "error" }>[],
): TutorBulkApproveTarget[] {
  return failed.map((row) => ({
    sourceId: row.sourceId,
    versionId: row.versionId,
    expectedRevision: row.expectedRevision,
    documentTitle: row.documentTitle,
    draftNumber: row.draftNumber,
  }));
}

export function parseTutorBulkApproveRequest(input: unknown): { ok: true; targets: TutorBulkApproveTarget[] } | { ok: false; code: "invalid" | "empty" } {
  if (!Array.isArray(input) || input.length === 0) return { ok: false, code: "empty" };
  if (input.length > 100) return { ok: false, code: "invalid" };
  const targets: TutorBulkApproveTarget[] = [];
  const seen = new Set<string>();
  for (const item of input) {
    const row = item && typeof item === "object" ? (item as Record<string, unknown>) : null;
    const sourceId = typeof row?.sourceId === "string" ? row.sourceId.trim() : "";
    const versionId = typeof row?.versionId === "string" ? row.versionId.trim() : "";
    const expectedRevision = typeof row?.expectedRevision === "string" ? row.expectedRevision.trim().toLowerCase() : "";
    const documentTitle = typeof row?.documentTitle === "string" && row.documentTitle.trim() ? row.documentTitle.trim().slice(0, 200) : "Untitled source";
    const draftNumber = typeof row?.draftNumber === "number" && Number.isInteger(row.draftNumber) ? row.draftNumber : null;
    if (!UUID.test(sourceId) || !UUID.test(versionId) || !SHA.test(expectedRevision)) return { ok: false, code: "invalid" };
    const key = tutorBulkApproveSelectionKey({ versionId, expectedRevision });
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push({ sourceId, versionId, expectedRevision, documentTitle, draftNumber });
  }
  if (targets.length === 0) return { ok: false, code: "empty" };
  return { ok: true, targets };
}

/** Mark a list row approved after a successful bulk item without waiting for a full refresh. */
export function applyTutorBulkApproveToRow(item: TutorSourceListItem, result: Extract<TutorBulkApproveItemResult, { status: "ok" }>): TutorSourceListItem {
  if (item.sourceId !== result.sourceId) return item;
  return {
    ...item,
    status: "approved",
    draftVersionId: null,
    draftNumber: null,
    draftSha: null,
    approvedVersionId: result.versionId,
    approvedNumber: result.versionNumber,
  };
}
