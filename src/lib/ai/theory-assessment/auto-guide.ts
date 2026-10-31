/** Automatic-marking guide rules. Pure: no provider and no database. */

export type AutoCriterion = {
  id: string;
  partKey: string;
  text: string;
  marks: number;
  alternatives: string[];
};

export type AutoMarkingMode = "criteria" | "reference";

/** Versioned default partial-credit policy. Keep in sync with SQL theory_auto_default_policy_text(). */
export const THEORY_AUTO_DEFAULT_POLICY_ID = "theory_auto_default_policy_v1";
export const THEORY_AUTO_DEFAULT_POLICY_VERSION = 1;
export const THEORY_AUTO_DEFAULT_POLICY_V1 =
  "Award marks for demonstrated understanding against the reference answer and the question maximum. Accept correct ideas in the student's own words; do not score by wording similarity. Credit completeness, reasoning, and response to the command word. Do not award marks for contradictions of the reference, irrelevant material, or repeated points. If the answer is blank, award zero. If the mark cannot be decided fairly from the evidence, mark the item for human review instead of guessing.";

export type AutoGuide = {
  answerKind: "typed";
  maximum: number;
  criteria: AutoCriterion[];
  partialCreditRules: string;
  units: string | null;
  roundingRule: string | null;
  markingMode: AutoMarkingMode;
  referenceAnswer: string | null;
  policyId: string;
  policyVersion: number;
  effectivePartialCreditRules: string;
};

const ID = /^[a-z0-9][a-z0-9_-]{0,40}$/;
const PART = /^[a-z0-9][a-z0-9/_-]{0,79}$/;

export function effectivePartialCreditRules(custom: string | null | undefined) {
  const trimmed = custom?.trim() ?? "";
  return trimmed.length >= 1 ? trimmed : THEORY_AUTO_DEFAULT_POLICY_V1;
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
    if (Number.isFinite(input.maximum) && sum !== input.maximum) problems.push("allocation_mismatch");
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
  const effective = effectivePartialCreditRules(custom || null);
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

/** Parse a frozen job snapshot guide (criteria or reference). */
export function parseFrozenAutoGuide(raw: unknown): AutoGuide | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const mode = row.markingMode === "reference" ? "reference" : "criteria";
  const criteria = Array.isArray(row.criteria) ? row.criteria : [];
  const checked = validateAutoGuide({
    answerKind: "typed",
    maximum: typeof row.maximum === "number" ? row.maximum : Number(row.maximum),
    criteria: criteria as AutoGuide["criteria"],
    partialCreditRules: typeof row.partialCreditRules === "string"
      ? row.partialCreditRules
      : typeof row.effectivePartialCreditRules === "string"
        ? row.effectivePartialCreditRules
        : "",
    units: typeof row.units === "string" ? row.units : null,
    roundingRule: typeof row.roundingRule === "string" ? row.roundingRule : null,
    markingMode: mode,
    referenceAnswer: typeof row.referenceAnswer === "string" ? row.referenceAnswer : null,
    policyId: typeof row.policyId === "string" ? row.policyId : THEORY_AUTO_DEFAULT_POLICY_ID,
    policyVersion: typeof row.policyVersion === "number" ? row.policyVersion : THEORY_AUTO_DEFAULT_POLICY_VERSION,
  });
  if (!checked.ok) return null;
  const effective = typeof row.effectivePartialCreditRules === "string" && row.effectivePartialCreditRules.trim()
    ? row.effectivePartialCreditRules.trim()
    : checked.guide.effectivePartialCreditRules;
  return { ...checked.guide, effectivePartialCreditRules: effective };
}

/** A later edit of the live guide must not replace the snapshot stored with the submission. */
export function frozenGuide(snapshot: { guide: AutoGuide | null }): AutoGuide | null {
  return snapshot.guide;
}
