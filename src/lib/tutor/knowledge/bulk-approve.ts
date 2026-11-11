/**
 * Pure helpers for Admin → Tutor sources bulk approval.
 * Server actions prepare a consolidated draft then approve with supersede lifecycle.
 */

import {
  tutorDocumentApproveEligible,
  tutorDocumentApproveSelectionKey,
  tutorDocumentApproveTarget,
  tutorDocumentFullyApproved,
  type TutorDocumentApproveTarget,
} from "./document-approve.ts";
import type { TutorSourceListItem } from "./desk-parse.ts";
import type { TutorApprovalConflict } from "./types.ts";

export const TUTOR_BULK_APPROVE_BATCH_SIZE = 5;

export type TutorBulkApproveTarget = TutorDocumentApproveTarget;

export type TutorBulkApproveItemResult =
  | {
      status: "ok";
      sourceId: string;
      versionId: string;
      versionNumber: number;
      contentSha256: string;
      outcome?: string;
    }
  | {
      status: "error";
      sourceId: string;
      curriculumFileId?: string | null;
      versionId: string;
      expectedRevision: string;
      documentTitle: string;
      draftNumber: number | null;
      code: string;
      detail?: string;
      preparedVersionId?: string;
      preparedRevision?: string;
      preparedScope?: {
        sectionCount: number | null;
        pageStart: number | null;
        pageEnd: number | null;
        totalPdfPages?: number | null;
        pages?: number[];
        extractedPages?: number[];
        approvedPages?: number[];
        siblingLivePages?: number[];
        emptyPages?: number[];
        blankPages?: number[];
        newlyIncludedPages?: number[];
        gapPages?: number[];
        hasUnexplainedGaps?: boolean;
        extractedPreparedComplete?: boolean;
        completePrepared?: boolean;
      } | null;
      conflicts?: TutorApprovalConflict[];
    };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA = /^[a-f0-9]{64}$/;

/** Documents awaiting review with enough identity to prepare/approve. Fully approved rows are excluded. */
export function tutorBulkApproveEligible(item: TutorSourceListItem): boolean {
  if (tutorDocumentFullyApproved(item)) return false;
  return tutorDocumentApproveEligible(item);
}

export function tutorBulkApproveTarget(item: TutorSourceListItem): TutorBulkApproveTarget | null {
  return tutorDocumentApproveTarget(item);
}

export function tutorBulkApproveSelectionKey(target: Pick<TutorBulkApproveTarget, "sourceId" | "versionId" | "expectedRevision">) {
  return tutorDocumentApproveSelectionKey(target);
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
  const newlyApproved = approved.filter((row) => row.outcome !== "already_approved");
  const alreadyApproved = approved.filter((row) => row.outcome === "already_approved");
  const failed = results.filter((row): row is Extract<TutorBulkApproveItemResult, { status: "error" }> => row.status === "error");
  const awaitingAcknowledgement = failed.filter((row) =>
    row.detail === "revision_changed"
    || (Boolean(row.preparedRevision) && row.code === "stale"),
  );
  const realFailed = failed.filter((row) => !awaitingAcknowledgement.includes(row));
  return {
    approvedCount: newlyApproved.length,
    alreadyApprovedCount: alreadyApproved.length,
    awaitingAcknowledgementCount: awaitingAcknowledgement.length,
    failedCount: realFailed.length,
    approved: newlyApproved,
    alreadyApproved,
    awaitingAcknowledgement,
    failed: realFailed,
  };
}

/** Keep only failed selections so retry does not re-submit successes. */
export function tutorBulkApproveRetryTargets(
  failed: readonly Extract<TutorBulkApproveItemResult, { status: "error" }>[],
): TutorBulkApproveTarget[] {
  return failed.map((row) => ({
    sourceId: row.sourceId,
    curriculumFileId: row.curriculumFileId ?? null,
    versionId: row.preparedVersionId && /^[0-9a-f-]{36}$/i.test(row.preparedVersionId) ? row.preparedVersionId : row.versionId,
    expectedRevision:
      row.preparedRevision && /^[a-f0-9]{64}$/.test(row.preparedRevision)
        ? row.preparedRevision
        : row.expectedRevision,
    documentTitle: row.documentTitle,
    draftNumber: row.draftNumber,
    awaitingReview: true,
    preparedScope: row.preparedScope ?? null,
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
    const curriculumFileId = typeof row?.curriculumFileId === "string" && UUID.test(row.curriculumFileId) ? row.curriculumFileId : null;
    const versionId = typeof row?.versionId === "string" ? row.versionId.trim() : "";
    const expectedRevision = typeof row?.expectedRevision === "string" ? row.expectedRevision.trim().toLowerCase() : "";
    const documentTitle = typeof row?.documentTitle === "string" && row.documentTitle.trim() ? row.documentTitle.trim().slice(0, 200) : "Untitled source";
    const draftNumber = typeof row?.draftNumber === "number" && Number.isInteger(row.draftNumber) ? row.draftNumber : null;
    if (!UUID.test(sourceId)) return { ok: false, code: "invalid" };
    if (versionId && !UUID.test(versionId)) return { ok: false, code: "invalid" };
    if (expectedRevision && !SHA.test(expectedRevision)) return { ok: false, code: "invalid" };
    const key = tutorBulkApproveSelectionKey({
      sourceId,
      versionId: versionId || sourceId,
      expectedRevision,
    });
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push({
      sourceId,
      curriculumFileId,
      versionId: versionId || sourceId,
      expectedRevision,
      documentTitle,
      draftNumber,
      awaitingReview: true,
    });
  }
  if (targets.length === 0) return { ok: false, code: "empty" };
  return { ok: true, targets };
}

/**
 * Apply a server-confirmed bulk approval to the list row.
 * Does not invent full-document approved coverage — refresh replaces counts.
 */
export function applyTutorBulkApproveToRow(item: TutorSourceListItem, result: Extract<TutorBulkApproveItemResult, { status: "ok" }>): TutorSourceListItem {
  if (item.sourceId !== result.sourceId) return item;
  const next: TutorSourceListItem = {
    ...item,
    draftVersionId: null,
    draftNumber: null,
    draftSha: null,
    approvedVersionId: result.versionId,
    approvedNumber: result.versionNumber,
    status: "approved",
    documentStatus: item.mixedStatus ? "mixed" : item.documentStatus === "mixed" ? "mixed" : "approved",
  };
  // Keep prior approvedCoverage; a follow-up refresh supplies the authoritative union.
  return next;
}
