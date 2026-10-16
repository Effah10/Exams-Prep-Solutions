import type { RevisionActivityKind, RevisionActivityStatus, RevisionPlan, RevisionPlanActivity } from "./types.ts";

const KINDS = new Set<RevisionActivityKind>(["weak_topic", "general_subject"]);
const STATUSES = new Set<RevisionActivityStatus>(["ready", "in_progress", "completed", "unavailable"]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function asString(value: unknown) {
  return typeof value === "string" && value.trim() ? value : null;
}

function asNumber(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function asBool(value: unknown) {
  return value === true;
}

function parseActivity(value: unknown): RevisionPlanActivity | null {
  const row = asRecord(value);
  if (!row) return null;
  const id = asString(row.id);
  const kind = asString(row.kind);
  const status = asString(row.status);
  const subjectId = asString(row.subjectId);
  const subjectSlug = asString(row.subjectSlug);
  const subjectName = asString(row.subjectName);
  const recommendedCount = asNumber(row.recommendedCount);
  if (!id || !kind || !KINDS.has(kind as RevisionActivityKind)) return null;
  if (!status || !STATUSES.has(status as RevisionActivityStatus)) return null;
  if (!subjectId || !subjectSlug || !subjectName || recommendedCount == null || recommendedCount < 1) return null;

  return {
    id,
    kind: kind as RevisionActivityKind,
    status: status as RevisionActivityStatus,
    position: asNumber(row.position) ?? undefined,
    subjectId,
    subjectSlug,
    subjectName,
    topicId: asString(row.topicId),
    topicName: asString(row.topicName),
    evidenceScored: asNumber(row.evidenceScored),
    evidenceCorrect: asNumber(row.evidenceCorrect),
    evidenceAccuracy: asNumber(row.evidenceAccuracy),
    recommendedCount,
    availableCount: asNumber(row.availableCount),
    attemptId: asString(row.attemptId),
    completedAt: asString(row.completedAt),
  };
}

export function parseRevisionPlan(value: unknown): RevisionPlan | null {
  const row = asRecord(value);
  if (!row) return null;
  const planId = asString(row.planId);
  const createdAt = asString(row.createdAt);
  const updatedAt = asString(row.updatedAt);
  const minimumEvidence = asNumber(row.minimumEvidence);
  const weakAccuracyBelow = asNumber(row.weakAccuracyBelow);
  if (!planId || !createdAt || !updatedAt || minimumEvidence == null || weakAccuracyBelow == null) return null;

  const activities = Array.isArray(row.activities) ? row.activities.flatMap((item) => {
    const parsed = parseActivity(item);
    return parsed ? [parsed] : [];
  }) : [];
  const completed = Array.isArray(row.completed) ? row.completed.flatMap((item) => {
    const parsed = parseActivity(item);
    return parsed ? [parsed] : [];
  }) : [];

  return {
    planId,
    createdAt,
    updatedAt,
    minimumEvidence,
    weakAccuracyBelow,
    entitled: asBool(row.entitled),
    activities,
    completed,
  };
}

export function parseRevisionStartResult(
  value: unknown,
):
  | { status: "ok"; action: "started" | "resume"; attemptId: string; plan: RevisionPlan }
  | { status: "unavailable"; code: string; plan: RevisionPlan }
  | null {
  const row = asRecord(value);
  if (!row) return null;
  const plan = parseRevisionPlan(row.plan);
  if (!plan) return null;

  if (row.status === "unavailable") {
    return { status: "unavailable", code: asString(row.code) ?? "content_unavailable", plan };
  }

  if (row.status !== "ok") return null;
  const action = asString(row.action);
  const attemptId = asString(row.attemptId);
  if ((action !== "started" && action !== "resume") || !attemptId) return null;
  return { status: "ok", action, attemptId, plan };
}

/** Largest Learn count supported by the eligible pool (mirrors the SQL helper). */
export function revisionRecommendedCount(availableCount: number) {
  if (!Number.isFinite(availableCount) || availableCount <= 0) return 0;
  if (availableCount >= 20) return 20;
  if (availableCount >= 15) return 15;
  if (availableCount >= 10) return 10;
  if (availableCount >= 5) return 5;
  return Math.floor(availableCount);
}
