/**
 * Paper marking scheme: selection, marks, optional component weights, and scoring.
 * Pure module — no database. Never hardcodes a subject, 20-mark ceiling, or 40/60 split.
 */

export const MARKING_SCHEME_SOURCES = ["printed", "extracted", "staff", "practice"] as const;
export type MarkingSchemeSource = (typeof MARKING_SCHEME_SOURCES)[number];

export const MARKING_SCHEME_STATUSES = ["draft", "approved"] as const;
export type MarkingSchemeStatus = (typeof MARKING_SCHEME_STATUSES)[number];

export const SELECTION_MODES = ["answer_all", "answer_any", "required_plus_any", "sections"] as const;
export type SelectionMode = (typeof SELECTION_MODES)[number];

export type SchemeSection = {
  key: string;
  label: string;
  questionIds: string[];
  /** How many questions the student must answer from this section. */
  pick: number;
};

export type SchemeComponent = {
  key: string;
  label: string;
  weightPercent: number;
  questionIds?: string[];
  questionKinds?: Array<"objective" | "theory">;
};

export type QuestionMarkException = {
  questionId: string;
  marks: number;
};

export type PaperMarkingSchemeRules = {
  selection: {
    mode: SelectionMode;
    count?: number | null;
    requiredQuestionIds?: string[];
    additionalCount?: number | null;
    sections?: SchemeSection[];
  };
  defaultMarksPerQuestion: number | null;
  questionExceptions: QuestionMarkException[];
  weighting: {
    mode: "unweighted" | "components";
    components: SchemeComponent[];
  };
};

export type PaperMarkingScheme = {
  id: string;
  version: number;
  status: MarkingSchemeStatus;
  source: MarkingSchemeSource;
  /** True only when staff verified printed/official weighting — never for AI guesses. */
  verified: boolean;
  label: string;
  conflicts: string[];
  rules: PaperMarkingSchemeRules;
  templateId: string | null;
  approvedAt: string | null;
};

export type SchemeQuestion = {
  questionId: string;
  kind: "objective" | "theory";
  marks: number | null;
  /** True when the student selected this question for submission (or must answer it). */
  selected: boolean;
  /** Marks the student earned on this question (0 if required but unanswered). */
  awarded: number;
};

export type ComponentScore = {
  key: string;
  label: string;
  weightPercent: number;
  earned: number;
  attainable: number;
  contribution: number;
};

export type PaperScoreBreakdown = {
  weightingMode: "unweighted" | "components";
  earned: number;
  attainable: number;
  percentage: number;
  /** Display label — always practice; never an official WASSCE grade. */
  resultLabelKey: "practicePaperPercentage";
  components: ComponentScore[];
  issues: string[];
};

export type MarksValidation = {
  ok: boolean;
  total: number;
  maximum: number | null;
  /** When point total differs from the scheme maximum — do not silently rescale. */
  mismatch: boolean;
  /** Credit cap for “state any N” style guides (max earnable among listed alternatives). */
  creditCap: number | null;
  issues: string[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function round2(value: number) {
  return Math.round(value * 100) / 100;
}

export function emptyMarkingSchemeRules(): PaperMarkingSchemeRules {
  return {
    selection: { mode: "answer_all" },
    defaultMarksPerQuestion: null,
    questionExceptions: [],
    weighting: { mode: "unweighted", components: [] },
  };
}

/** Resolve marks for a question: exception → stored marks → default. */
export function resolveQuestionMarks(
  questionId: string,
  storedMarks: number | null,
  rules: PaperMarkingSchemeRules,
): number | null {
  const exception = rules.questionExceptions.find((row) => row.questionId === questionId);
  if (exception && exception.marks > 0) return exception.marks;
  if (storedMarks != null && storedMarks > 0) return storedMarks;
  if (rules.defaultMarksPerQuestion != null && rules.defaultMarksPerQuestion > 0) {
    return rules.defaultMarksPerQuestion;
  }
  return null;
}

/** Validate scheme structure. Weights must total 100 when components mode is on. */
export function validateMarkingSchemeRules(
  rules: PaperMarkingSchemeRules,
  paperQuestionIds: string[],
): string[] {
  const issues: string[] = [];
  const idSet = new Set(paperQuestionIds);
  const mode = rules.selection.mode;

  if (!SELECTION_MODES.includes(mode)) {
    issues.push("unsupported_selection_rule");
    return issues;
  }

  if (mode === "answer_any") {
    const count = rules.selection.count ?? null;
    if (count == null || count < 1 || count > paperQuestionIds.length) {
      issues.push("selection_count_invalid");
    }
  }

  if (mode === "required_plus_any") {
    const required = rules.selection.requiredQuestionIds ?? [];
    const additional = rules.selection.additionalCount ?? null;
    if (!required.length) issues.push("selection_required_missing");
    if (new Set(required).size !== required.length) issues.push("selection_required_duplicate");
    if (required.some((id) => !idSet.has(id))) issues.push("selection_required_unknown");
    if (additional == null || additional < 0 || required.length + additional > paperQuestionIds.length) {
      issues.push("selection_additional_invalid");
    }
  }

  if (mode === "sections") {
    const sections = rules.selection.sections ?? [];
    if (!sections.length) {
      issues.push("selection_sections_missing");
    } else {
      const seen = new Set<string>();
      for (const section of sections) {
        if (!section.key.trim() || !section.label.trim()) issues.push("selection_section_invalid");
        if (section.pick < 1 || section.pick > section.questionIds.length) {
          issues.push("selection_section_pick_invalid");
        }
        for (const id of section.questionIds) {
          if (!idSet.has(id)) issues.push("selection_section_unknown");
          if (seen.has(id)) issues.push("selection_section_overlap");
          seen.add(id);
        }
      }
    }
  }

  if (rules.weighting.mode === "components") {
    const components = rules.weighting.components;
    if (!components.length) {
      issues.push("weights_missing");
    } else {
      const total = components.reduce((sum, row) => sum + (Number(row.weightPercent) || 0), 0);
      if (Math.abs(total - 100) > 0.01) issues.push("weights_must_total_100");
      for (const row of components) {
        if (!row.key.trim() || !row.label.trim()) issues.push("weight_label_required");
        if (!(row.weightPercent > 0)) issues.push("weight_percent_required");
        if (row.weightPercent < 0 || row.weightPercent > 100) issues.push("weight_percent_range");
      }
    }
  }

  for (const exception of rules.questionExceptions) {
    if (!idSet.has(exception.questionId) || !(exception.marks > 0)) {
      issues.push("question_exception_invalid");
    }
  }

  return [...new Set(issues)];
}

/**
 * Validate marking-point totals against the scheme maximum.
 * Flags mismatch instead of silently rescaling.
 * creditCap: when the guide lists more acceptable answers than the stem requires
 * (e.g. “state any two” with six listed), only creditCap marks can be earned.
 */
export function validateMarkingPoints(input: {
  points: Array<{ text: string; marks: number }>;
  maximum: number | null;
  /** Max marks a student can earn (often equals maximum; may be lower than sum of alternatives). */
  creditCap?: number | null;
}): MarksValidation {
  const points = input.points
    .map((point) => ({ text: point.text.trim(), marks: Number(point.marks) || 0 }))
    .filter((point) => point.text.length > 0 && point.marks > 0);
  const total = round2(points.reduce((sum, point) => sum + point.marks, 0));
  const maximum = input.maximum != null && input.maximum > 0 ? input.maximum : null;
  const creditCap =
    input.creditCap != null && input.creditCap > 0
      ? input.creditCap
      : maximum;
  const issues: string[] = [];
  if (!points.length) issues.push("marks_missing");
  const mismatch = maximum != null && Math.abs(total - maximum) > 0.01;
  if (mismatch) issues.push("marks_mismatch");
  if (creditCap != null && maximum != null && creditCap > maximum) {
    issues.push("credit_cap_exceeds_maximum");
  }
  return {
    ok: issues.length === 0,
    total,
    maximum,
    mismatch,
    creditCap,
    issues,
  };
}

/** Detect stem patterns like “state any two” → credit cap of 2 units when unit marks known. */
export function detectCreditCapFromStem(stem: string, unitMarks: number | null, maximum: number | null): number | null {
  const match = /\b(?:state|list|give|outline|identify|mention)\s+any\s+(\d+|two|three|four|five|six)\b/i.exec(stem);
  if (!match) return maximum;
  const word = match[1]!.toLowerCase();
  const countMap: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6 };
  const count = countMap[word] ?? Number(word);
  if (!Number.isFinite(count) || count < 1) return maximum;
  if (unitMarks != null && unitMarks > 0) return round2(count * unitMarks);
  if (maximum != null && maximum > 0) return maximum;
  return count;
}

function marksOf(question: SchemeQuestion, rules: PaperMarkingSchemeRules): number {
  return resolveQuestionMarks(question.questionId, question.marks, rules) ?? 0;
}

/** Which question IDs count toward the attainable maximum under the selection rule. */
export function attainableQuestionIds(
  questions: SchemeQuestion[],
  rules: PaperMarkingSchemeRules,
): { requiredIds: string[]; optionalSlots: number; issues: string[] } {
  const mode = rules.selection.mode;
  const allIds = questions.map((q) => q.questionId);
  const issues: string[] = [];

  if (mode === "answer_all") {
    return { requiredIds: allIds, optionalSlots: 0, issues };
  }

  if (mode === "answer_any") {
    const count = rules.selection.count ?? 0;
    if (count < 1) issues.push("selection_count_invalid");
    return { requiredIds: [], optionalSlots: count, issues };
  }

  if (mode === "required_plus_any") {
    const required = rules.selection.requiredQuestionIds ?? [];
    const additional = rules.selection.additionalCount ?? 0;
    return { requiredIds: required, optionalSlots: additional, issues };
  }

  if (mode === "sections") {
    const sections = rules.selection.sections ?? [];
    const requiredIds: string[] = [];
    let optionalSlots = 0;
    for (const section of sections) {
      if (section.pick >= section.questionIds.length) {
        requiredIds.push(...section.questionIds);
      } else {
        optionalSlots += section.pick;
      }
    }
    return { requiredIds, optionalSlots, issues };
  }

  issues.push("unsupported_selection_rule");
  return { requiredIds: [], optionalSlots: 0, issues };
}

function equalPoolMarks(questions: SchemeQuestion[], rules: PaperMarkingSchemeRules, ids: string[]): number | null {
  const pool = questions.filter((q) => ids.includes(q.questionId));
  if (!pool.length) return null;
  const values = pool.map((q) => marksOf(q, rules));
  if (values.some((v) => v <= 0)) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (min !== max) return null;
  return min;
}

/** Attainable raw maximum for the paper under the frozen scheme (unweighted denominator). */
export function computeAttainableMaximum(questions: SchemeQuestion[], rules: PaperMarkingSchemeRules): {
  attainable: number | null;
  issues: string[];
} {
  const { requiredIds, optionalSlots, issues } = attainableQuestionIds(questions, rules);
  const mode = rules.selection.mode;

  if (mode === "answer_all") {
    const sum = questions.reduce((total, q) => total + marksOf(q, rules), 0);
    return { attainable: sum > 0 ? sum : null, issues };
  }

  if (mode === "answer_any") {
    const common = equalPoolMarks(questions, rules, questions.map((q) => q.questionId));
    if (common == null) return { attainable: null, issues: [...issues, "unequal_question_marks"] };
    return { attainable: optionalSlots * common, issues };
  }

  if (mode === "required_plus_any") {
    const requiredSum = questions
      .filter((q) => requiredIds.includes(q.questionId))
      .reduce((total, q) => total + marksOf(q, rules), 0);
    if (optionalSlots === 0) return { attainable: requiredSum > 0 ? requiredSum : null, issues };
    const optionalIds = questions.filter((q) => !requiredIds.includes(q.questionId)).map((q) => q.questionId);
    const common = equalPoolMarks(questions, rules, optionalIds);
    if (common == null) return { attainable: null, issues: [...issues, "unequal_question_marks"] };
    return { attainable: requiredSum + optionalSlots * common, issues };
  }

  if (mode === "sections") {
    let sum = 0;
    for (const section of rules.selection.sections ?? []) {
      const common = equalPoolMarks(questions, rules, section.questionIds);
      if (common == null) return { attainable: null, issues: [...issues, "unequal_question_marks"] };
      sum += section.pick * common;
    }
    return { attainable: sum > 0 ? sum : null, issues };
  }

  return { attainable: null, issues: [...issues, "unsupported_selection_rule"] };
}

/**
 * Awarded raw total.
 * Required unanswered slots contribute 0 and stay in the denominator.
 * Unused optional questions are excluded (only the best / selected optional slots count).
 */
export function computeEarnedRaw(questions: SchemeQuestion[], rules: PaperMarkingSchemeRules): number {
  const mode = rules.selection.mode;

  if (mode === "answer_all") {
    return round2(questions.reduce((sum, q) => sum + Math.max(0, q.awarded), 0));
  }

  if (mode === "answer_any") {
    const count = rules.selection.count ?? 0;
    const ranked = questions
      .filter((q) => q.selected)
      .map((q) => Math.max(0, q.awarded))
      .sort((a, b) => b - a)
      .slice(0, count);
    return round2(ranked.reduce((sum, v) => sum + v, 0));
  }

  if (mode === "required_plus_any") {
    const required = new Set(rules.selection.requiredQuestionIds ?? []);
    const additional = rules.selection.additionalCount ?? 0;
    let earned = 0;
    for (const q of questions) {
      if (required.has(q.questionId)) earned += Math.max(0, q.awarded);
    }
    const optional = questions
      .filter((q) => q.selected && !required.has(q.questionId))
      .map((q) => Math.max(0, q.awarded))
      .sort((a, b) => b - a)
      .slice(0, additional);
    earned += optional.reduce((sum, v) => sum + v, 0);
    return round2(earned);
  }

  if (mode === "sections") {
    let earned = 0;
    for (const section of rules.selection.sections ?? []) {
      const sectionQs = questions.filter((q) => section.questionIds.includes(q.questionId) && q.selected);
      const ranked = sectionQs
        .map((q) => Math.max(0, q.awarded))
        .sort((a, b) => b - a)
        .slice(0, section.pick);
      // Unfilled required picks from a section contribute 0 (denominator still uses pick * marks).
      while (ranked.length < section.pick) ranked.push(0);
      earned += ranked.reduce((sum, v) => sum + v, 0);
    }
    return round2(earned);
  }

  return 0;
}

function questionsForComponent(questions: SchemeQuestion[], component: SchemeComponent): SchemeQuestion[] {
  if (component.questionIds?.length) {
    const set = new Set(component.questionIds);
    return questions.filter((q) => set.has(q.questionId));
  }
  if (component.questionKinds?.length) {
    const kinds = new Set(component.questionKinds);
    return questions.filter((q) => kinds.has(q.kind));
  }
  return questions;
}

/** Restrict a selection rule to the questions that belong to one weighting component. */
export function narrowSelectionToQuestions(
  selection: PaperMarkingSchemeRules["selection"],
  questionIds: string[],
): PaperMarkingSchemeRules["selection"] {
  const set = new Set(questionIds);
  if (selection.mode === "sections") {
    const sections = (selection.sections ?? [])
      .map((section) => {
        const ids = section.questionIds.filter((id) => set.has(id));
        if (!ids.length) return null;
        return {
          ...section,
          questionIds: ids,
          pick: Math.min(section.pick, ids.length),
        };
      })
      .filter((section): section is SchemeSection => section != null);
    return { mode: "sections", sections };
  }
  if (selection.mode === "answer_any") {
    return {
      mode: "answer_any",
      count: Math.min(selection.count ?? 0, questionIds.length),
    };
  }
  if (selection.mode === "required_plus_any") {
    return {
      mode: "required_plus_any",
      requiredQuestionIds: (selection.requiredQuestionIds ?? []).filter((id) => set.has(id)),
      additionalCount: selection.additionalCount ?? 0,
    };
  }
  return { mode: "answer_all" };
}

/** Score a paper attempt against a frozen scheme. */
export function scorePaperAttempt(questions: SchemeQuestion[], scheme: Pick<PaperMarkingScheme, "rules" | "verified" | "source">): PaperScoreBreakdown {
  const rules = scheme.rules;
  const issues = [...validateMarkingSchemeRules(rules, questions.map((q) => q.questionId))];
  const { attainable, issues: attainIssues } = computeAttainableMaximum(questions, rules);
  issues.push(...attainIssues);

  const earned = computeEarnedRaw(questions, rules);
  const max = attainable ?? 0;
  const unweightedPct = max > 0 ? round2((100 * earned) / max) : 0;

  if (rules.weighting.mode !== "components" || !rules.weighting.components.length) {
    if (!scheme.verified && scheme.source === "practice") {
      // practice scheme is explicit — not an issue
    } else if (!scheme.verified) {
      issues.push("unverified_weighting");
    }
    return {
      weightingMode: "unweighted",
      earned,
      attainable: max,
      percentage: unweightedPct,
      resultLabelKey: "practicePaperPercentage",
      components: [],
      issues: [...new Set(issues)],
    };
  }

  const components: ComponentScore[] = [];
  let percentage = 0;
  for (const component of rules.weighting.components) {
    const subset = questionsForComponent(questions, component);
    // Keep the parent selection (e.g. theory pick-4) instead of answer_all, so
    // unselected section questions stay out of the component denominator.
    const subsetRules: PaperMarkingSchemeRules = {
      ...rules,
      selection: narrowSelectionToQuestions(
        rules.selection,
        subset.map((q) => q.questionId),
      ),
      weighting: { mode: "unweighted", components: [] },
    };
    const { attainable: compMax } = computeAttainableMaximum(subset, subsetRules);
    const compEarned = computeEarnedRaw(subset, subsetRules);
    const attainableComp = compMax ?? 0;
    const rawRatio = attainableComp > 0 ? compEarned / attainableComp : 0;
    const contribution = round2(rawRatio * component.weightPercent);
    percentage = round2(percentage + contribution);
    components.push({
      key: component.key,
      label: component.label,
      weightPercent: component.weightPercent,
      earned: compEarned,
      attainable: attainableComp,
      contribution,
    });
  }

  if (!scheme.verified) issues.push("practice_scheme_in_use");

  return {
    weightingMode: "components",
    earned,
    attainable: max,
    percentage,
    resultLabelKey: "practicePaperPercentage",
    components,
    issues: [...new Set(issues)],
  };
}

/** Prefer printed instructions; flag conflicts with extracted marks. Never treat AI as official WAEC. */
export function resolveSchemeSource(input: {
  printedInstructions: string | null;
  printedMarksFound: boolean;
  extractedMarksFound: boolean;
  staffEdited: boolean;
  verified: boolean;
}): { source: MarkingSchemeSource; conflicts: string[]; practiceFallback: boolean } {
  const conflicts: string[] = [];
  if (input.printedMarksFound && input.extractedMarksFound) {
    // Caller compares values; we only note potential conflict when both exist without verification.
    if (!input.verified) conflicts.push("printed_vs_extracted_unverified");
  }
  if (input.staffEdited) {
    return { source: "staff", conflicts, practiceFallback: !input.verified };
  }
  if (input.printedMarksFound || (input.printedInstructions && /\bmarks?\b/i.test(input.printedInstructions))) {
    return { source: "printed", conflicts, practiceFallback: !input.verified };
  }
  if (input.extractedMarksFound) {
    return { source: "extracted", conflicts, practiceFallback: !input.verified };
  }
  // Practice schemes use the banner, not a red conflict code.
  return { source: "practice", conflicts, practiceFallback: true };
}

export function parseMarkingScheme(raw: unknown): PaperMarkingScheme | null {
  const row = record(raw);
  if (!row) return null;
  const id = text(row.id);
  const version = numberOrNull(row.version);
  const status = text(row.status) as MarkingSchemeStatus;
  const source = text(row.source) as MarkingSchemeSource;
  if (!id || version == null || !MARKING_SCHEME_STATUSES.includes(status) || !MARKING_SCHEME_SOURCES.includes(source)) {
    return null;
  }
  const rulesRaw = record(row.rules) ?? emptyMarkingSchemeRules();
  const selectionRaw = record(rulesRaw.selection) ?? { mode: "answer_all" };
  const mode = text(selectionRaw.mode) as SelectionMode;
  const weightingRaw = record(rulesRaw.weighting) ?? { mode: "unweighted", components: [] };
  const componentsRaw = Array.isArray(weightingRaw.components) ? weightingRaw.components : [];
  const exceptionsRaw = Array.isArray(rulesRaw.questionExceptions) ? rulesRaw.questionExceptions : [];
  const sectionsRaw = Array.isArray(selectionRaw.sections) ? selectionRaw.sections : [];

  const rules: PaperMarkingSchemeRules = {
    selection: {
      mode: SELECTION_MODES.includes(mode) ? mode : "answer_all",
      count: numberOrNull(selectionRaw.count),
      requiredQuestionIds: Array.isArray(selectionRaw.requiredQuestionIds)
        ? selectionRaw.requiredQuestionIds.filter((id): id is string => typeof id === "string" && UUID.test(id))
        : [],
      additionalCount: numberOrNull(selectionRaw.additionalCount),
      sections: sectionsRaw
        .map((section) => {
          const s = record(section);
          if (!s) return null;
          return {
            key: text(s.key),
            label: text(s.label),
            questionIds: Array.isArray(s.questionIds)
              ? s.questionIds.filter((id): id is string => typeof id === "string" && UUID.test(id))
              : [],
            pick: numberOrNull(s.pick) ?? 0,
          };
        })
        .filter((section): section is SchemeSection => Boolean(section)),
    },
    defaultMarksPerQuestion: numberOrNull(rulesRaw.defaultMarksPerQuestion),
    questionExceptions: exceptionsRaw
      .map((item) => {
        const ex = record(item);
        if (!ex) return null;
        const questionId = text(ex.questionId);
        const marks = numberOrNull(ex.marks);
        if (!UUID.test(questionId) || marks == null) return null;
        return { questionId, marks };
      })
      .filter((item): item is QuestionMarkException => Boolean(item)),
    weighting: {
      mode: text(weightingRaw.mode) === "components" ? "components" : "unweighted",
      components: componentsRaw.flatMap((item): SchemeComponent[] => {
        const c = record(item);
        if (!c) return [];
        return [
          {
            key: text(c.key),
            label: text(c.label),
            weightPercent: numberOrNull(c.weightPercent) ?? 0,
            questionIds: Array.isArray(c.questionIds)
              ? c.questionIds.filter((id): id is string => typeof id === "string" && UUID.test(id))
              : undefined,
            questionKinds: Array.isArray(c.questionKinds)
              ? c.questionKinds.filter((k): k is "objective" | "theory" => k === "objective" || k === "theory")
              : undefined,
          },
        ];
      }),
    },
  };

  const conflicts = Array.isArray(row.conflicts)
    ? row.conflicts.filter((item): item is string => typeof item === "string")
    : [];

  return {
    id,
    version,
    status,
    source,
    verified: Boolean(row.verified),
    label: text(row.label) || "Paper marking scheme",
    conflicts,
    rules,
    templateId: text(row.templateId) || null,
    approvedAt: text(row.approvedAt) || null,
  };
}

/** Build a frozen snapshot object for exam_attempts.paper_snapshot.markingScheme. */
export function freezeSchemeSnapshot(scheme: PaperMarkingScheme): Record<string, unknown> {
  return {
    id: scheme.id,
    version: scheme.version,
    status: scheme.status,
    source: scheme.source,
    verified: scheme.verified,
    label: scheme.label,
    conflicts: scheme.conflicts,
    rules: scheme.rules,
    templateId: scheme.templateId,
    approvedAt: scheme.approvedAt,
    frozenAt: new Date().toISOString(),
  };
}

/** Derive scheme selection from legacy paper selection fields when no scheme row exists yet. */
export function rulesFromLegacySelection(input: {
  questionSelectionRule: string | null;
  questionSelectionConfig: {
    count?: number | null;
    requiredQuestionIds?: string[];
    additionalCount?: number | null;
  } | null;
}): PaperMarkingSchemeRules {
  const rules = emptyMarkingSchemeRules();
  const mode = (input.questionSelectionRule ?? "answer_all") as SelectionMode;
  if (SELECTION_MODES.includes(mode) && mode !== "sections") {
    rules.selection.mode = mode;
  }
  if (mode === "answer_any") {
    rules.selection.count = input.questionSelectionConfig?.count ?? null;
  }
  if (mode === "required_plus_any") {
    rules.selection.requiredQuestionIds = input.questionSelectionConfig?.requiredQuestionIds ?? [];
    rules.selection.additionalCount = input.questionSelectionConfig?.additionalCount ?? null;
  }
  return rules;
}

/** Seed editor draft from legacy selection when no scheme row exists yet. */
export function legacySchemeDraft(input: {
  questionSelectionRule: string | null;
  questionSelectionConfig: {
    count?: number | null;
    requiredQuestionIds?: string[];
    additionalCount?: number | null;
  } | null;
  instructions: string | null;
  members?: Array<{ questionId: string; questionType: string; marks: number | null }>;
}): { rules: PaperMarkingSchemeRules; source: string; verified: boolean; practiceFallback: boolean; conflicts: string[] } {
  const rules = rulesFromLegacySelection(input);
  const meta = resolveSchemeSource({
    printedInstructions: input.instructions,
    printedMarksFound: Boolean(input.instructions && /\bmarks?\b/i.test(input.instructions)),
    extractedMarksFound: false,
    staffEdited: false,
    verified: false,
  });
  const conflicts = [...meta.conflicts];
  const members = input.members ?? [];
  const hasObjective = members.some((m) => m.questionType === "objective");
  const hasTheory = members.some((m) => m.questionType === "theory");
  if (hasObjective && hasTheory) {
    // Prefer labelled Objective/Theory sections over a single paper-wide “any N of all”.
    const seeded = seedMixedSectionSelection(members, {
      theoryPick:
        input.questionSelectionRule === "answer_any" && input.questionSelectionConfig?.count
          ? input.questionSelectionConfig.count
          : null,
      theoryRequiredIds: input.questionSelectionConfig?.requiredQuestionIds ?? [],
      theoryAdditional: input.questionSelectionConfig?.additionalCount ?? null,
      legacyMode: input.questionSelectionRule,
    });
    rules.selection = seeded.selection;
    conflicts.push(...seeded.conflicts);
  }
  return {
    rules,
    source: meta.source,
    verified: false,
    practiceFallback: meta.practiceFallback,
    conflicts: [...new Set(conflicts)],
  };
}

export type MixedSectionMember = {
  questionId: string;
  questionType: string;
  marks: number | null;
};

/**
 * Build Objective + Theory selection sections for a mixed paper.
 * Ambiguous legacy paper-wide “answer any N of all members” is flagged, not silently kept.
 */
export function seedMixedSectionSelection(
  members: MixedSectionMember[],
  options: {
    theoryPick?: number | null;
    theoryRequiredIds?: string[];
    theoryAdditional?: number | null;
    legacyMode?: string | null;
  } = {},
): { selection: PaperMarkingSchemeRules["selection"]; conflicts: string[] } {
  const objectiveIds = members.filter((m) => m.questionType === "objective").map((m) => m.questionId);
  const theoryIds = members.filter((m) => m.questionType === "theory").map((m) => m.questionId);
  const conflicts: string[] = [];
  const legacy = options.legacyMode ?? null;
  if (
    legacy === "answer_any" &&
    options.theoryPick != null &&
    options.theoryPick > 0 &&
    options.theoryPick <= members.length &&
    objectiveIds.length > 0 &&
    theoryIds.length > 0 &&
    options.theoryPick !== theoryIds.length
  ) {
    // Legacy count spans the whole paper — do not invent Objective/Theory splits silently.
    conflicts.push("legacy_selection_ambiguous_mixed");
  }

  let theoryPick = theoryIds.length;
  let theoryRequired: string[] = [];
  if (options.theoryRequiredIds?.length) {
    theoryRequired = options.theoryRequiredIds.filter((id) => theoryIds.includes(id));
    const additional = options.theoryAdditional ?? 0;
    theoryPick = theoryRequired.length + Math.max(0, additional);
  } else if (options.theoryPick != null && options.theoryPick > 0 && options.theoryPick <= theoryIds.length) {
    theoryPick = options.theoryPick;
  } else if (
    legacy === "answer_any" &&
    options.theoryPick != null &&
    options.theoryPick <= theoryIds.length &&
    !conflicts.includes("legacy_selection_ambiguous_mixed")
  ) {
    theoryPick = options.theoryPick;
  }

  const sections: SchemeSection[] = [];
  if (objectiveIds.length) {
    sections.push({
      key: "objective",
      label: "Objective",
      questionIds: objectiveIds,
      pick: objectiveIds.length,
    });
  }
  if (theoryIds.length) {
    sections.push({
      key: "theory",
      label: "Theory",
      questionIds: theoryIds,
      pick: Math.min(Math.max(1, theoryPick), theoryIds.length),
    });
  }
  return {
    selection: { mode: "sections", sections },
    conflicts,
  };
}

/** Plain one-line summary, e.g. “Objective: answer all 50. Theory: answer 4 of 8.” */
export function summarizeMixedSelection(
  rules: PaperMarkingSchemeRules,
  members: MixedSectionMember[],
): { objective: string | null; theory: string | null; plain: string; studentInstructions: string | null } {
  const objectiveCount = members.filter((m) => m.questionType === "objective").length;
  const theoryCount = members.filter((m) => m.questionType === "theory").length;
  let objectivePick: number | null = null;
  let theoryPick: number | null = null;

  if (rules.selection.mode === "sections") {
    for (const section of rules.selection.sections ?? []) {
      if (section.key === "objective" || /objective/i.test(section.label)) objectivePick = section.pick;
      if (section.key === "theory" || /theory/i.test(section.label)) theoryPick = section.pick;
    }
  } else if (rules.selection.mode === "answer_all") {
    if (objectiveCount) objectivePick = objectiveCount;
    if (theoryCount) theoryPick = theoryCount;
  } else if (rules.selection.mode === "answer_any") {
    const count = rules.selection.count ?? 0;
    if (objectiveCount && !theoryCount) objectivePick = count;
    else if (theoryCount && !objectiveCount) theoryPick = count;
    else {
      if (objectiveCount) objectivePick = objectiveCount;
      if (theoryCount) theoryPick = count;
    }
  }

  if (objectivePick == null && objectiveCount) objectivePick = objectiveCount;
  if (theoryPick == null && theoryCount) theoryPick = theoryCount;

  const objective =
    objectivePick == null
      ? null
      : objectivePick >= objectiveCount
        ? `answer all ${objectiveCount}`
        : `answer ${objectivePick} of ${objectiveCount}`;
  const theory =
    theoryPick == null
      ? null
      : theoryPick >= theoryCount
        ? `answer all ${theoryCount}`
        : `answer ${theoryPick} of ${theoryCount}`;

  const parts: string[] = [];
  if (objective) parts.push(`Objective: ${objective}.`);
  if (theory) parts.push(`Theory: ${theory}.`);

  // Student-facing sentence used on start/attempt screens.
  let studentInstructions: string | null = null;
  if (objectiveCount && theoryCount && objectivePick != null && theoryPick != null) {
    const objectiveClause =
      objectivePick >= objectiveCount
        ? `Answer all ${objectiveCount} objective questions`
        : `Answer any ${objectivePick} of ${objectiveCount} objective questions`;
    const theoryClause =
      theoryPick >= theoryCount
        ? `all ${theoryCount} theory questions`
        : `any ${theoryPick} of ${theoryCount} theory questions`;
    studentInstructions = `${objectiveClause} and ${theoryClause}.`;
  } else if (objective && !theory) {
    studentInstructions = `Answer ${objective.replace(/^answer /, "")} objective questions.`;
  } else if (theory && !objective) {
    studentInstructions = `Answer ${theory.replace(/^answer /, "")} theory questions.`;
  }

  return { objective, theory, plain: parts.join(" ").trim(), studentInstructions };
}

/**
 * Suggest practice component weights from section attainable marks.
 * Never labelled as official WAEC — caller must keep source=practice / verified=false.
 */
export function calculatePracticeWeightsFromPaperTotal(input: {
  members: MixedSectionMember[];
  rules: PaperMarkingSchemeRules;
  /** Staff-editable paper total. When null, uses objective + theory attainable raw marks. */
  paperTotal?: number | null;
}): {
  objectiveRaw: number;
  theoryRaw: number;
  paperTotal: number;
  objectivePercent: number;
  theoryPercent: number;
  components: SchemeComponent[];
  issues: string[];
} {
  const issues: string[] = [];
  const objectiveMembers = input.members.filter((m) => m.questionType === "objective");
  const theoryMembers = input.members.filter((m) => m.questionType === "theory");

  const objectiveSection = input.rules.selection.sections?.find(
    (s) => s.key === "objective" || /objective/i.test(s.label),
  );
  const theorySection = input.rules.selection.sections?.find(
    (s) => s.key === "theory" || /theory/i.test(s.label),
  );

  const objectivePick = objectiveSection?.pick ?? objectiveMembers.length;
  const objectiveMarksEach =
    objectiveMembers.length && objectiveMembers.every((m) => (m.marks ?? 0) > 0)
      ? Math.min(...objectiveMembers.map((m) => Number(m.marks) || 0))
      : input.rules.defaultMarksPerQuestion && input.rules.defaultMarksPerQuestion > 0
        ? input.rules.defaultMarksPerQuestion
        : 1;
  const objectiveRaw = round2(objectivePick * objectiveMarksEach);

  let theoryRaw = 0;
  if (theorySection) {
    const theoryQs = theoryMembers.filter((m) => theorySection.questionIds.includes(m.questionId));
    const marks = theoryQs.map((m) => Number(m.marks) || 0).filter((v) => v > 0);
    if (marks.length && marks.every((v) => v === marks[0])) {
      theoryRaw = round2(theorySection.pick * marks[0]!);
    } else if (marks.length) {
      // Unequal theory marks — sum the top `pick` mark values as an estimate.
      theoryRaw = round2(
        [...marks].sort((a, b) => b - a).slice(0, theorySection.pick).reduce((sum, v) => sum + v, 0),
      );
      issues.push("theory_marks_unequal_estimate");
    }
  } else if (theoryMembers.length) {
    theoryRaw = round2(theoryMembers.reduce((sum, m) => sum + (Number(m.marks) || 0), 0));
  }

  const derivedTotal = round2(objectiveRaw + theoryRaw);
  let paperTotal =
    input.paperTotal != null && input.paperTotal > 0 ? round2(input.paperTotal) : derivedTotal;
  if (!(paperTotal > 0)) {
    issues.push("paper_total_invalid");
    paperTotal = 100;
  }
  if (objectiveRaw > paperTotal) {
    issues.push("objective_exceeds_paper_total");
  }
  const remainderTheory = round2(Math.max(0, paperTotal - objectiveRaw));
  const objectivePercent =
    paperTotal > 0 ? round2((objectiveRaw / paperTotal) * 100) : 0;
  const theoryPercent = round2(100 - objectivePercent);

  if (Math.abs(objectiveRaw + remainderTheory - paperTotal) > 0.01) {
    issues.push("remainder_mismatch");
  }

  return {
    objectiveRaw,
    theoryRaw: remainderTheory,
    paperTotal,
    objectivePercent,
    theoryPercent,
    components: [
      {
        key: "objective",
        label: "Objective",
        weightPercent: objectivePercent,
        questionKinds: ["objective"],
      },
      {
        key: "theory",
        label: "Theory",
        weightPercent: theoryPercent,
        questionKinds: ["theory"],
      },
    ],
    issues: [...new Set(issues)],
  };
}

/** Ensure mixed weighted mode uses exactly the two fixed Objective/Theory rows. */
export function ensureMixedWeightComponents(components: SchemeComponent[]): SchemeComponent[] {
  const objective = components.find((c) => c.key === "objective" || /objective/i.test(c.label));
  const theory = components.find((c) => c.key === "theory" || /theory/i.test(c.label));
  return [
    {
      key: "objective",
      label: "Objective",
      weightPercent: Number(objective?.weightPercent) || 0,
      questionKinds: ["objective"],
    },
    {
      key: "theory",
      label: "Theory",
      weightPercent: Number(theory?.weightPercent) || 0,
      questionKinds: ["theory"],
    },
  ];
}

/** Per-field weight issues for inline UI (replaces a single weight_component_invalid blob). */
export function weightFieldIssues(components: SchemeComponent[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const row of components) {
    const key = row.key || row.label || "component";
    const issues: string[] = [];
    if (!row.key.trim() || !row.label.trim()) issues.push("weight_label_required");
    if (!(row.weightPercent > 0)) issues.push("weight_percent_required");
    if (row.weightPercent < 0 || row.weightPercent > 100) issues.push("weight_percent_range");
    if (issues.length) out[key] = issues;
  }
  const total = components.reduce((sum, row) => sum + (Number(row.weightPercent) || 0), 0);
  if (components.length && Math.abs(total - 100) > 0.01) {
    out._total = ["weights_must_total_100"];
  }
  return out;
}
