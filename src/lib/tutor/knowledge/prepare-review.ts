/**
 * Prepare / metadata-confirm helpers mirrored by migration 091.
 * retainedApprovedSiblingsOnly is authored inside admin_repair_tutor_curriculum_document.
 */

export type TutorRepairReviewPayload = {
  needsManualReview?: boolean | null;
  approvedSiblings?: unknown;
  conflicts?: unknown;
  blockedOriginalIds?: unknown;
  retainedApprovedSiblingsOnly?: boolean | null;
};

/**
 * Trust the repair-authored sole-reason flag only.
 * Do not infer from approvedSiblings + empty conflicts/blocked.
 */
export function tutorRepairRetainedApprovedSiblingsOnly(repair: TutorRepairReviewPayload | null | undefined) {
  return repair?.retainedApprovedSiblingsOnly === true;
}

/** Prepare may clear needsManualReview only for the explicit sibling-only case. */
export function tutorPrepareClearsManualReview(repair: TutorRepairReviewPayload | null | undefined) {
  return tutorRepairRetainedApprovedSiblingsOnly(repair);
}

/** Confirm-as-shown requires the displayed workspace hash under the row lock. */
export function tutorWorkspaceConfirmRevisionMatches(
  expectedRevision: string | null | undefined,
  liveContentSha256: string | null | undefined,
) {
  const expected = typeof expectedRevision === "string" ? expectedRevision.trim().toLowerCase() : "";
  const live = typeof liveContentSha256 === "string" ? liveContentSha256.trim().toLowerCase() : "";
  if (!/^[a-f0-9]{64}$/.test(expected) || !/^[a-f0-9]{64}$/.test(live)) return false;
  return expected === live;
}
