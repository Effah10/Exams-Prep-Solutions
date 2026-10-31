/** Guide setup shown to an admin. Pure: no database and no provider. */

import {
  THEORY_AUTO_DEFAULT_POLICY_ID,
  THEORY_AUTO_DEFAULT_POLICY_VERSION,
  validateAutoGuide,
  type AutoCriterion,
  type AutoMarkingMode,
} from "../ai/theory-assessment/auto-guide.ts";
import { parseTheoryReferenceReview, type TheoryReferenceReview } from "./theory-auto-reference.ts";

export const AUTO_GUIDE_STATUSES = ["configured", "renew", "missing", "unsupported"] as const;
export type AutoGuideStatus = (typeof AUTO_GUIDE_STATUSES)[number];

export type AutoGuideAllocation = { key: string; label: string | null; maximum: number };
export type AutoGuideImport = { text: string; marks: number | null; partKey: string };

export type TheoryAutoSetupPreview = {
  status: string;
  markingMode: AutoMarkingMode | null;
  proposedMode: AutoMarkingMode | null;
  maximum: number | null;
  referencePreview: string | null;
  referenceSource: string | null;
  setupIssues: string[];
  questionRevision: string | null;
  guideEnabled: boolean;
  guideRevision: string | null;
  policyId: string;
  policyVersion: number;
};

export type TheoryAutoGuideView = {
  questionId: string;
  attemptQuestionId: string | null;
  questionText: string;
  status: AutoGuideStatus;
  reason: string | null;
  questionRevision: string | null;
  maximum: number | null;
  allocations: AutoGuideAllocation[];
  importedPoints: AutoGuideImport[];
  setupPreview: TheoryAutoSetupPreview | null;
  /** Existing imported / bank reference rows for review. Empty when none. */
  referenceReviews: TheoryReferenceReview[];
  guide: {
    enabled: boolean;
    criteria: AutoCriterion[];
    partialCreditRules: string;
    units: string | null;
    roundingRule: string | null;
    questionRevision: string;
    contentRevision: string;
    markingMode: AutoMarkingMode;
    referenceAnswer: string | null;
    policyId: string;
    policyVersion: number;
  } | null;
};

export type GuideCriterionDraft = { id: string; partKey: string; text: string; marks: string; alternatives: string };
export type GuideDraft = { criteria: GuideCriterionDraft[]; partialCreditRules: string; units: string; roundingRule: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REVISION = /^[a-f0-9]{64}$/;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown) {
  return typeof value === "string" ? value : "";
}

function numberOrNull(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function criterion(value: unknown): AutoCriterion | null {
  const row = record(value);
  if (!row || typeof row.id !== "string" || typeof row.text !== "string") return null;
  const marks = numberOrNull(row.marks);
  if (marks === null) return null;
  const alternatives = Array.isArray(row.alternatives) ? row.alternatives.filter((item): item is string => typeof item === "string") : [];
  return { id: row.id, partKey: typeof row.partKey === "string" ? row.partKey : "", text: row.text, marks, alternatives };
}

function markingMode(value: unknown): AutoMarkingMode {
  return value === "reference" ? "reference" : "criteria";
}

export function parseSetupPreview(raw: unknown): TheoryAutoSetupPreview | null {
  const row = record(raw);
  if (!row) return null;
  const issues = Array.isArray(row.setupIssues)
    ? row.setupIssues.filter((item): item is string => typeof item === "string")
    : [];
  return {
    status: text(row.status) || "setup_required",
    markingMode: row.markingMode === "reference" || row.markingMode === "criteria" ? row.markingMode : null,
    proposedMode: row.proposedMode === "reference" || row.proposedMode === "criteria" ? row.proposedMode : null,
    maximum: numberOrNull(row.maximum),
    referencePreview: text(row.referencePreview) || null,
    referenceSource: text(row.referenceSource) || null,
    setupIssues: issues,
    questionRevision: REVISION.test(text(row.questionRevision)) ? text(row.questionRevision) : null,
    guideEnabled: row.guideEnabled === true,
    guideRevision: REVISION.test(text(row.guideRevision)) ? text(row.guideRevision) : null,
    policyId: text(row.policyId) || THEORY_AUTO_DEFAULT_POLICY_ID,
    policyVersion: numberOrNull(row.policyVersion) ?? THEORY_AUTO_DEFAULT_POLICY_VERSION,
  };
}

/** Whether bank content is ready to enable without retyping criteria. */
export function canEnableFromBank(preview: TheoryAutoSetupPreview | null | undefined) {
  if (!preview) return false;
  if (preview.guideEnabled && preview.status === "configured") return false;
  return preview.setupIssues.length === 0 && (preview.proposedMode === "criteria" || preview.proposedMode === "reference");
}

export function parseTheoryAutoGuide(raw: unknown): TheoryAutoGuideView | null {
  const row = record(raw);
  if (!row || !UUID.test(text(row.questionId))) return null;
  const status = text(row.status);
  if (!(AUTO_GUIDE_STATUSES as readonly string[]).includes(status)) return null;
  const revision = text(row.questionRevision);
  const guide = record(row.guide);
  const criteria = Array.isArray(guide?.criteria) ? guide.criteria.flatMap((item) => {
    const parsed = criterion(item);
    return parsed ? [parsed] : [];
  }) : [];
  return {
    questionId: text(row.questionId).toLowerCase(),
    attemptQuestionId: UUID.test(text(row.attemptQuestionId)) ? text(row.attemptQuestionId).toLowerCase() : null,
    questionText: text(row.questionText),
    status: status as AutoGuideStatus,
    reason: text(row.reason) || null,
    questionRevision: REVISION.test(revision) ? revision : null,
    maximum: numberOrNull(row.maximum),
    allocations: (Array.isArray(row.allocations) ? row.allocations : []).flatMap((item) => {
      const target = record(item);
      const maximum = numberOrNull(target?.maximum);
      if (!target || maximum === null) return [];
      return [{ key: text(target.key), label: text(target.label) || null, maximum }];
    }),
    importedPoints: (Array.isArray(row.importedPoints) ? row.importedPoints : []).flatMap((item) => {
      const point = record(item);
      if (!point || !text(point.text).trim()) return [];
      return [{ text: text(point.text), marks: numberOrNull(point.marks), partKey: text(point.partKey) }];
    }),
    setupPreview: parseSetupPreview(row.setupPreview),
    referenceReviews: Array.isArray(row.referenceReviews)
      ? row.referenceReviews.flatMap((item) => {
          const parsed = parseTheoryReferenceReview(item);
          return parsed ? [parsed] : [];
        })
      : [],
    guide: guide && typeof guide.contentRevision === "string" && REVISION.test(guide.contentRevision)
      ? {
          enabled: guide.enabled === true,
          criteria,
          partialCreditRules: text(guide.partialCreditRules),
          units: text(guide.units) || null,
          roundingRule: text(guide.roundingRule) || null,
          questionRevision: text(guide.questionRevision),
          contentRevision: guide.contentRevision,
          markingMode: markingMode(guide.markingMode),
          referenceAnswer: text(guide.referenceAnswer) || null,
          policyId: text(guide.policyId) || THEORY_AUTO_DEFAULT_POLICY_ID,
          policyVersion: numberOrNull(guide.policyVersion) ?? THEORY_AUTO_DEFAULT_POLICY_VERSION,
        }
      : null,
  };
}

function cents(value: number) {
  return Math.round(value * 100);
}

/** Imported points fill the form only when every point is complete and the totals already match. */
export function prefillImportedCriteria(view: Pick<TheoryAutoGuideView, "allocations" | "importedPoints">): GuideCriterionDraft[] | null {
  const points = view.importedPoints;
  if (!points.length || !view.allocations.length) return null;
  if (points.some((point) => !point.text.trim() || point.marks === null || point.marks <= 0)) return null;
  if (points.some((point) => !view.allocations.some((target) => target.key === point.partKey))) return null;
  for (const target of view.allocations) {
    const sum = points.filter((point) => point.partKey === target.key).reduce((total, point) => total + cents(point.marks ?? 0), 0);
    if (sum !== cents(target.maximum)) return null;
  }
  return points.map((point, index) => ({
    id: `imported-${index + 1}`,
    partKey: point.partKey,
    text: point.text,
    marks: String(point.marks),
    alternatives: "",
  }));
}

export function guideDraftFromView(view: TheoryAutoGuideView): GuideDraft {
  if (view.guide) {
    return {
      criteria: view.guide.criteria.map((item) => ({
        id: item.id,
        partKey: item.partKey,
        text: item.text,
        marks: String(item.marks),
        alternatives: item.alternatives.join("\n"),
      })),
      partialCreditRules: view.guide.partialCreditRules,
      units: view.guide.units ?? "",
      roundingRule: view.guide.roundingRule ?? "",
    };
  }
  return {
    criteria: prefillImportedCriteria(view) ?? [{ id: "c1", partKey: view.allocations[0]?.key ?? "", text: "", marks: "", alternatives: "" }],
    partialCreditRules: "",
    units: "",
    roundingRule: "",
  };
}

export function allocatedCents(draft: GuideDraft) {
  return draft.criteria.reduce((total, item) => {
    const marks = Number(item.marks);
    return Number.isFinite(marks) ? total + cents(marks) : total;
  }, 0);
}

export function guideDraftProblems(view: TheoryAutoGuideView, draft: GuideDraft) {
  if (view.status === "unsupported" || view.maximum === null) return ["unsupported_answer"];
  const checked = validateAutoGuide({
    answerKind: "typed",
    maximum: view.maximum,
    markingMode: "criteria",
    partialCreditRules: draft.partialCreditRules,
    units: draft.units,
    roundingRule: draft.roundingRule,
    criteria: draft.criteria.map((item) => ({
      id: item.id,
      partKey: item.partKey,
      text: item.text,
      marks: Number(item.marks),
      alternatives: item.alternatives.split("\n").map((line) => line.trim()).filter(Boolean),
    })),
  });
  if (!checked.ok) return checked.problems;
  for (const target of view.allocations) {
    const sum = draft.criteria
      .filter((item) => item.partKey === target.key)
      .reduce((total, item) => total + cents(Number(item.marks) || 0), 0);
    if (sum !== cents(target.maximum)) return ["allocation_mismatch"];
  }
  return [];
}

/** A reload replaces the revision on screen. Typed criteria stay until the admin reviews them. */
export function guideAfterReload(current: GuideDraft, dirty: boolean, next: TheoryAutoGuideView): GuideDraft {
  return dirty ? current : guideDraftFromView(next);
}
