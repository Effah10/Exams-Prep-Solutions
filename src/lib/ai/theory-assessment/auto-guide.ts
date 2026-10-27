/** Automatic-marking guide rules. Pure: no provider and no database. */

export type AutoCriterion = {
  id: string;
  partKey: string;
  text: string;
  marks: number;
  alternatives: string[];
};

export type AutoGuide = {
  answerKind: "typed";
  maximum: number;
  criteria: AutoCriterion[];
  partialCreditRules: string;
  units: string | null;
  roundingRule: string | null;
};

const ID = /^[a-z0-9][a-z0-9_-]{0,40}$/;
const PART = /^[a-z0-9][a-z0-9/_-]{0,79}$/;

export function validateAutoGuide(input: {
  answerKind: string;
  maximum: number;
  criteria: Array<{ id?: string; partKey?: string; text?: string; marks?: unknown; alternatives?: unknown }>;
  partialCreditRules: string;
  units?: string | null;
  roundingRule?: string | null;
}): { ok: true; guide: AutoGuide } | { ok: false; problems: string[] } {
  const problems: string[] = [];
  if (input.answerKind !== "typed") problems.push("unsupported_answer");
  if (!Number.isFinite(input.maximum) || input.maximum <= 0) problems.push("maximum");
  const rules = input.partialCreditRules.trim();
  if (rules.length < 1 || rules.length > 2000) problems.push("partial_credit_rules");
  const criteria: AutoCriterion[] = [];
  const seen = new Set<string>();
  let sum = 0;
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
  const units = input.units?.trim() || null;
  const roundingRule = input.roundingRule?.trim() || null;
  if (units && units.length > 80) problems.push("units");
  if (roundingRule && roundingRule.length > 200) problems.push("rounding_rule");
  if (problems.length) return { ok: false, problems: [...new Set(problems)] };
  return {
    ok: true,
    guide: { answerKind: "typed", maximum: input.maximum, criteria, partialCreditRules: rules, units, roundingRule },
  };
}

/** A later edit of the live guide must not replace the snapshot stored with the submission. */
export function frozenGuide(snapshot: { guide: AutoGuide | null }): AutoGuide | null {
  return snapshot.guide;
}
