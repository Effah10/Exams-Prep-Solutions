/** Automatic-marking guide rules. Pure: no provider and no database. */

export type AutoCriterion = {
  id: string;
  partKey: string;
  text: string;
  marks: number;
  alternatives: string[];
};

export type AutoReferenceSource = "approved_suggestion" | "model_answer" | "unconfirmed_answer" | "provisional";

export type AutoRubricPoint = { partKey?: string; text: string; marks?: number; approved?: boolean };

export type AutoMarkingMode = "criteria" | "reference";

/** Versioned default partial-credit policy. Keep in sync with SQL theory_auto_default_policy_text_for(). */
export const THEORY_AUTO_DEFAULT_POLICY_ID_V1 = "theory_auto_default_policy_v1";
export const THEORY_AUTO_DEFAULT_POLICY_V1 =
  "Award marks for demonstrated understanding against the reference answer and the question maximum. Accept correct ideas in the student's own words; do not score by wording similarity. Credit completeness, reasoning, and response to the command word. Do not award marks for contradictions of the reference, irrelevant material, or repeated points. If the answer is blank, award zero. If the mark cannot be decided fairly from the evidence, mark the item for human review instead of guessing.";

/** Current default for newly enabled guides. Existing frozen jobs keep their snapshot policy. */
export const THEORY_AUTO_DEFAULT_POLICY_ID = "theory_auto_default_policy_v2";
export const THEORY_AUTO_DEFAULT_POLICY_VERSION = 2;
export const THEORY_AUTO_DEFAULT_POLICY_V2 =
  "Award marks for demonstrated understanding against the reference answer and the question maximum, using any part allocations described in the reference. Accept correct ideas in the student's own words, short valid answers, common abbreviations, and mathematical notation; do not score by wording similarity or answer length. Credit completeness, reasoning, and response to the command word. For multipart answers, credit each correct part and leave wrong or blank parts at zero; do not withhold credit from a correct part because another part failed. Do not award marks for contradictions of the reference, irrelevant material, repeated points, or clearly meaningless text. If the answer is blank, award zero. Clearly incorrect, irrelevant, or meaningless responses must receive awardedTotal 0 with short respectful feedback — not human review. Reserve needs_review only when two fair marks are genuinely plausible from the evidence. Never invent a mark for missing guides, missing answers, timeouts, or invalid model output.";

export type AutoGuide = {
  answerKind: "typed";
  maximum: number;
  criteria: AutoCriterion[];
  partialCreditRules: string;
  units: string | null;
  roundingRule: string | null;
  markingMode: AutoMarkingMode;
  referenceAnswer: string | null;
  referenceSource?: AutoReferenceSource;
  /** False when no approved criteria exist and the marks alone are fixed. Undefined on older jobs. */
  approvedGuide?: boolean;
  rubric?: AutoRubricPoint[];
  policyId: string;
  policyVersion: number;
  effectivePartialCreditRules: string;
};

const ID = /^[a-z0-9][a-z0-9_-]{0,40}$/;
const PART = /^[a-z0-9][a-z0-9/_-]{0,79}$/;

export function effectivePartialCreditRules(custom: string | null | undefined, policyId?: string | null) {
  const trimmed = custom?.trim() ?? "";
  if (trimmed.length >= 1) return trimmed;
  return policyId === THEORY_AUTO_DEFAULT_POLICY_ID_V1 || policyId === "theory_auto_default_policy_v1"
    ? THEORY_AUTO_DEFAULT_POLICY_V1
    : THEORY_AUTO_DEFAULT_POLICY_V2;
}

export function validateAutoGuide(input: {
  answerKind: string;
  maximum: number;
  criteria: Array<{ id?: string; partKey?: string; text?: string; marks?: unknown; alternatives?: unknown }>;
  partialCreditRules?: string | null;
  units?: string | null;
  roundingRule?: string | null;
  markingMode?: string | null;
  referenceAnswer?: string | null;
  policyId?: string | null;
  policyVersion?: number | null;
}): { ok: true; guide: AutoGuide } | { ok: false; problems: string[] } {
  const problems: string[] = [];
  if (input.answerKind !== "typed") problems.push("unsupported_answer");
  if (!Number.isFinite(input.maximum) || input.maximum <= 0) problems.push("maximum");
  const mode: AutoMarkingMode = input.markingMode === "reference" ? "reference" : "criteria";
  const custom = input.partialCreditRules?.trim() ?? "";
  if (custom.length > 2000) problems.push("partial_credit_rules");
  const criteria: AutoCriterion[] = [];
  const seen = new Set<string>();
  let sum = 0;

  if (mode === "reference") {
    if (input.criteria.length > 0) problems.push("criteria_forbidden");
    const reference = input.referenceAnswer?.trim() ?? "";
    if (reference.length < 1 || reference.length > 20000) problems.push("reference_answer");
  } else {
    for (const item of input.criteria) {
      const id = item.id ?? "";
      if (!ID.test(id)) problems.push("criterion_id");
      else if (seen.has(id)) problems.push("duplicate_criterion");
      else seen.add(id);
      const partKey = item.partKey ?? "";
      if (partKey !== "" && !PART.test(partKey)) problems.push("part_key");
      const text = item.text?.trim() ?? "";
      if (!text) problems.push("criterion_text");
      const marks = typeof item.marks === "number" ? item.marks : Number.NaN;
      if (!Number.isFinite(marks) || marks <= 0) problems.push("criterion_marks");
      else sum += marks;
      const alternatives = Array.isArray(item.alternatives) ? item.alternatives : [];
      if (item.alternatives !== undefined && !Array.isArray(item.alternatives)) problems.push("alternatives");
      const clean: string[] = [];
      for (const alternative of alternatives) {
        if (typeof alternative !== "string" || alternative.trim().length < 1) problems.push("alternatives");
        else clean.push(alternative.trim());
      }
      if (ID.test(id) && text && Number.isFinite(marks) && marks > 0) {
        criteria.push({ id, partKey, text, marks, alternatives: clean });
      }
    }
    if (input.criteria.length < 1) problems.push("criteria_required");
    if (Number.isFinite(input.maximum) && Math.abs(sum - input.maximum) > 0.001) problems.push("allocation_mismatch");
  }

  const units = input.units?.trim() || null;
  const roundingRule = input.roundingRule?.trim() || null;
  if (units && units.length > 80) problems.push("units");
  if (roundingRule && roundingRule.length > 200) problems.push("rounding_rule");
  const policyId = input.policyId?.trim() || THEORY_AUTO_DEFAULT_POLICY_ID;
  const policyVersion = Number.isFinite(input.policyVersion) && (input.policyVersion as number) >= 1
    ? Math.floor(input.policyVersion as number)
    : THEORY_AUTO_DEFAULT_POLICY_VERSION;
  if (problems.length) return { ok: false, problems: [...new Set(problems)] };
  const effective = effectivePartialCreditRules(custom || null, policyId);
  return {
    ok: true,
    guide: {
      answerKind: "typed",
      maximum: input.maximum,
      criteria: mode === "reference" ? [] : criteria,
      partialCreditRules: custom || effective,
      units,
      roundingRule,
      markingMode: mode,
      referenceAnswer: mode === "reference" ? (input.referenceAnswer?.trim() ?? null) : (input.referenceAnswer?.trim() || null),
      policyId,
      policyVersion,
      effectivePartialCreditRules: effective,
    },
  };
}

const REFERENCE_SOURCES: readonly string[] = ["approved_suggestion", "model_answer", "unconfirmed_answer", "provisional"];

function parseRubric(raw: unknown): AutoRubricPoint[] {
  return (Array.isArray(raw) ? raw : []).slice(0, 60).flatMap((item) => {
    if (!item || typeof item !== "object" || typeof item.text !== "string" || !item.text.trim()) return [];
    return [{
      ...(typeof item.partKey === "string" ? { partKey: item.partKey } : {}),
      text: item.text.trim().slice(0, 1500),
      ...(typeof item.marks === "number" && Number.isFinite(item.marks) ? { marks: item.marks } : {}),
      approved: item.approved === true,
    }];
  });
}

/** Parse a frozen job snapshot guide (criteria or reference).
 * Missing policy id on historical snapshots defaults to v1 — never silently upgrade to v2.
 */
export function parseFrozenAutoGuide(raw: unknown): AutoGuide | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const mode = row.markingMode === "reference" ? "reference" : "criteria";
  const criteria = Array.isArray(row.criteria) ? row.criteria : [];
  const frozenEffective = typeof row.effectivePartialCreditRules === "string" && row.effectivePartialCreditRules.trim()
    ? row.effectivePartialCreditRules.trim()
    : null;
  const policyId = typeof row.policyId === "string" && row.policyId.trim()
    ? row.policyId.trim()
    : THEORY_AUTO_DEFAULT_POLICY_ID_V1;
  const policyVersion = typeof row.policyVersion === "number" && Number.isFinite(row.policyVersion)
    ? Math.floor(row.policyVersion)
    : policyId === THEORY_AUTO_DEFAULT_POLICY_ID ? THEORY_AUTO_DEFAULT_POLICY_VERSION : 1;
  const checked = validateAutoGuide({
    answerKind: "typed",
    maximum: typeof row.maximum === "number" ? row.maximum : Number(row.maximum),
    criteria: criteria as AutoGuide["criteria"],
    partialCreditRules: typeof row.partialCreditRules === "string"
      ? row.partialCreditRules
      : frozenEffective ?? "",
    units: typeof row.units === "string" ? row.units : null,
    roundingRule: typeof row.roundingRule === "string" ? row.roundingRule : null,
    markingMode: mode,
    referenceAnswer: typeof row.referenceAnswer === "string" ? row.referenceAnswer : null,
    policyId,
    policyVersion,
  });
  if (!checked.ok) return null;
  return {
    ...checked.guide,
    referenceSource: REFERENCE_SOURCES.includes(String(row.referenceSource)) ? row.referenceSource as AutoReferenceSource : undefined,
    ...(typeof row.approvedGuide === "boolean" ? { approvedGuide: row.approvedGuide } : {}),
    rubric: parseRubric(row.rubric),
    policyId,
    policyVersion,
    effectivePartialCreditRules: frozenEffective ?? checked.guide.effectivePartialCreditRules,
  };
}

/** A later edit of the live guide must not replace the snapshot stored with the submission. */
export function frozenGuide(snapshot: { guide: AutoGuide | null }): AutoGuide | null {
  return snapshot.guide;
}
