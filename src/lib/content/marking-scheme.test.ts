import assert from "node:assert/strict";
import test from "node:test";

import {
  computeAttainableMaximum,
  detectCreditCapFromStem,
  emptyMarkingSchemeRules,
  resolveSchemeSource,
  scorePaperAttempt,
  validateMarkingPoints,
  validateMarkingSchemeRules,
  type PaperMarkingSchemeRules,
  type SchemeQuestion,
} from "./marking-scheme.ts";

function q(id: string, marks: number, awarded: number, selected = true, kind: "objective" | "theory" = "theory"): SchemeQuestion {
  return { questionId: id, kind, marks, awarded, selected };
}

test("unweighted paper out of 120 shows earned/attainable percentage", () => {
  const rules = emptyMarkingSchemeRules();
  rules.selection.mode = "answer_all";
  const questions = Array.from({ length: 6 }, (_, i) => q(`00000000-0000-4000-8000-00000000000${i}`, 20, i < 5 ? 15 : 15));
  // 6 × 20 = 120; earned 6 × 15 = 90 → 75%
  const score = scorePaperAttempt(questions, { rules, verified: true, source: "printed" });
  assert.equal(score.weightingMode, "unweighted");
  assert.equal(score.attainable, 120);
  assert.equal(score.earned, 90);
  assert.equal(score.percentage, 75);
  assert.equal(score.resultLabelKey, "practicePaperPercentage");
});

test("mixed paper with unequal component weights totals 100 and scores contributions", () => {
  const rules: PaperMarkingSchemeRules = {
    ...emptyMarkingSchemeRules(),
    weighting: {
      mode: "components",
      components: [
        {
          key: "objective",
          label: "Objective",
          weightPercent: 40,
          questionKinds: ["objective"],
        },
        {
          key: "theory",
          label: "Theory",
          weightPercent: 60,
          questionKinds: ["theory"],
        },
      ],
    },
  };
  assert.deepEqual(validateMarkingSchemeRules(rules, ["a", "b"]), []);

  const questions: SchemeQuestion[] = [
    ...Array.from({ length: 40 }, (_, i) =>
      q(`10000000-0000-4000-8000-${String(i).padStart(12, "0")}`, 1, i < 30 ? 1 : 0, true, "objective"),
    ),
    ...Array.from({ length: 4 }, (_, i) =>
      q(`20000000-0000-4000-8000-${String(i).padStart(12, "0")}`, 20, 10, true, "theory"),
    ),
  ];
  // Objective: 30/40 = 0.75 → 30 contribution; Theory: 40/80 = 0.5 → 30 contribution; total 60%
  const score = scorePaperAttempt(questions, { rules, verified: false, source: "practice" });
  assert.equal(score.weightingMode, "components");
  assert.equal(score.components.length, 2);
  assert.equal(score.components[0]!.earned, 30);
  assert.equal(score.components[0]!.attainable, 40);
  assert.equal(score.components[0]!.contribution, 30);
  assert.equal(score.components[1]!.earned, 40);
  assert.equal(score.components[1]!.attainable, 80);
  assert.equal(score.components[1]!.contribution, 30);
  assert.equal(score.percentage, 60);
  assert.ok(score.issues.includes("practice_scheme_in_use"));
});

test("mixed 50 + choose 5 of 8 scores only the required theory marks", () => {
  const rules = emptyMarkingSchemeRules();
  const objective = Array.from({ length: 50 }, (_, i) => q(`o${i}`, 1, i < 40 ? 1 : 0, true, "objective"));
  const theory = Array.from({ length: 8 }, (_, i) => q(`t${i}`, 20, 15, i < 5));
  rules.selection = {
    mode: "sections",
    sections: [
      { key: "objective", label: "Objective", questionIds: objective.map((item) => item.questionId), pick: 50 },
      { key: "theory", label: "Theory", questionIds: theory.map((item) => item.questionId), pick: 5 },
    ],
  };
  const score = () => scorePaperAttempt([...objective, ...theory], { rules, verified: false, source: "practice" });
  const raw = score();
  assert.equal(raw.earned, 115);
  assert.equal(raw.attainable, 150);
  assert.equal(raw.percentage, 76.67);
  rules.weighting = {
    mode: "components",
    components: [
      { key: "objective", label: "Objective", weightPercent: 40, questionKinds: ["objective"] },
      { key: "theory", label: "Theory", weightPercent: 60, questionKinds: ["theory"] },
    ],
  };
  const weighted = score();
  assert.deepEqual(weighted.components.map((component) => component.contribution), [32, 45]);
  assert.equal(weighted.percentage, 77);
});

test("weights must total 100%", () => {
  const rules = emptyMarkingSchemeRules();
  rules.weighting = {
    mode: "components",
    components: [
      { key: "a", label: "A", weightPercent: 40, questionKinds: ["objective"] },
      { key: "b", label: "B", weightPercent: 50, questionKinds: ["theory"] },
    ],
  };
  assert.ok(validateMarkingSchemeRules(rules, []).includes("weights_must_total_100"));
});

test("blank weight percent is weight_percent_required, not a generic invalid blob", () => {
  const rules = emptyMarkingSchemeRules();
  rules.weighting = {
    mode: "components",
    components: [
      { key: "objective", label: "Objective", weightPercent: 60, questionKinds: ["objective"] },
      { key: "theory", label: "Theory", weightPercent: 0, questionKinds: ["theory"] },
    ],
  };
  const issues = validateMarkingSchemeRules(rules, []);
  assert.ok(issues.includes("weight_percent_required"));
  assert.ok(!issues.includes("weight_component_invalid"));
});

test("mixed section summary and calculate-from-total practice split", async () => {
  const { seedMixedSectionSelection, summarizeMixedSelection, calculatePracticeWeightsFromPaperTotal } = await import(
    "./marking-scheme.ts"
  );
  const members = [
    ...Array.from({ length: 50 }, (_, i) => ({
      questionId: `10000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      questionType: "objective",
      marks: 1,
    })),
    ...Array.from({ length: 8 }, (_, i) => ({
      questionId: `20000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      questionType: "theory",
      marks: 20,
    })),
  ];
  const seeded = seedMixedSectionSelection(members, { theoryPick: 4 });
  assert.equal(seeded.selection.mode, "sections");
  const summary = summarizeMixedSelection({ ...emptyMarkingSchemeRules(), selection: seeded.selection }, members);
  assert.match(summary.plain, /Objective: answer all 50/i);
  assert.match(summary.plain, /Theory: answer 4 of 8/i);
  assert.equal(
    summary.studentInstructions,
    "Answer all 50 objective questions and any 4 of 8 theory questions.",
  );
  const calc = calculatePracticeWeightsFromPaperTotal({
    members,
    rules: { ...emptyMarkingSchemeRules(), selection: seeded.selection },
    paperTotal: 100,
  });
  assert.equal(calc.objectiveRaw, 50);
  assert.equal(calc.theoryRaw, 50);
  assert.equal(calc.objectivePercent, 50);
  assert.equal(calc.theoryPercent, 50);
});

test("130 raw practice total leaves 80 theory marks at 20 each; 40/60 only changes percentage", async () => {
  const { seedMixedSectionSelection, calculatePracticeWeightsFromPaperTotal } = await import("./marking-scheme.ts");
  const members = [
    ...Array.from({ length: 50 }, (_, i) => ({
      questionId: `10000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      questionType: "objective",
      marks: 1,
    })),
    ...Array.from({ length: 8 }, (_, i) => ({
      questionId: `20000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      questionType: "theory",
      marks: 20,
    })),
  ];
  const seeded = seedMixedSectionSelection(members, { theoryPick: 4 });
  const calc = calculatePracticeWeightsFromPaperTotal({
    members,
    rules: { ...emptyMarkingSchemeRules(), selection: seeded.selection },
    paperTotal: 130,
  });
  assert.equal(calc.objectiveRaw, 50);
  assert.equal(calc.theoryRaw, 80);
  assert.equal(calc.paperTotal, 130);
  assert.equal(calc.objectivePercent, Math.round((50 / 130) * 10000) / 100);
  assert.equal(calc.theoryPercent, Math.round((100 - 50 / 130 * 100) * 100) / 100);
  // Each of four equally valued theory answers is 20 raw marks.
  assert.equal(80 / 4, 20);

  const questions: SchemeQuestion[] = [
    ...members.slice(0, 50).map((m, i) => q(m.questionId, 1, i < 40 ? 1 : 0, true, "objective")),
    ...members.slice(50, 54).map((m) => q(m.questionId, 20, 15, true, "theory")),
    ...members.slice(54).map((m) => q(m.questionId, 20, 0, false, "theory")),
  ];
  const rulesRaw: PaperMarkingSchemeRules = {
    ...emptyMarkingSchemeRules(),
    selection: seeded.selection,
    weighting: { mode: "unweighted", components: [] },
  };
  const raw = scorePaperAttempt(questions, { rules: rulesRaw, verified: false, source: "practice" });
  // Attainable: 50 obj + 4×20 theory = 130; earned: 40 + 4×15 = 100 → ~76.92%
  assert.equal(raw.attainable, 130);
  assert.equal(raw.earned, 100);
  assert.equal(raw.percentage, Math.round((100 / 130) * 10000) / 100);

  const rulesWeighted: PaperMarkingSchemeRules = {
    ...rulesRaw,
    weighting: {
      mode: "components",
      components: [
        { key: "objective", label: "Objective", weightPercent: 40, questionKinds: ["objective"] },
        { key: "theory", label: "Theory", weightPercent: 60, questionKinds: ["theory"] },
      ],
    },
  };
  const weighted = scorePaperAttempt(questions, { rules: rulesWeighted, verified: false, source: "practice" });
  // Objective 40/50 → 32 contribution; Theory 60/80 → 45; total 77%
  assert.equal(weighted.components[0]!.attainable, 50);
  assert.equal(weighted.components[1]!.attainable, 80);
  assert.equal(weighted.components[0]!.earned, 40);
  assert.equal(weighted.components[1]!.earned, 60);
  assert.equal(weighted.percentage, 77);
  // Raw marks unchanged by the percentage weighting.
  assert.equal(weighted.earned, 100);
  assert.notEqual(weighted.percentage, raw.percentage);
});

test("compulsory + optional sections: unused optionals excluded; unanswered required stay in denominator", () => {
  const a1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
  const a2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
  const b1 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
  const b2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";
  const b3 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3";
  const b4 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4";
  const rules: PaperMarkingSchemeRules = {
    ...emptyMarkingSchemeRules(),
    selection: {
      mode: "sections",
      sections: [
        { key: "A", label: "Section A", questionIds: [a1, a2], pick: 1 },
        { key: "B", label: "Section B", questionIds: [b1, b2, b3, b4], pick: 3 },
      ],
    },
  };
  const { attainable } = computeAttainableMaximum(
    [q(a1, 20, 0), q(a2, 20, 0), q(b1, 20, 0), q(b2, 20, 0), q(b3, 20, 0), q(b4, 20, 0)],
    rules,
  );
  // 1 from A + 3 from B = 4 × 20 = 80
  assert.equal(attainable, 80);

  const questions: SchemeQuestion[] = [
    q(a1, 20, 18, true), // answered A
    q(a2, 20, 0, false), // unused optional in A — excluded
    q(b1, 20, 10, true),
    q(b2, 20, 12, true),
    q(b3, 20, 0, false), // required pick left unanswered → 0 in numerator, still in denom
    q(b4, 20, 0, false),
  ];
  // Only 2 of 3 section B picks selected → third slot awards 0
  const score = scorePaperAttempt(questions, { rules, verified: true, source: "printed" });
  assert.equal(score.attainable, 80);
  assert.equal(score.earned, 18 + 10 + 12 + 0); // 40
  assert.equal(score.percentage, 50);
});

test("required_plus_any keeps unanswered required in denominator", () => {
  const r1 = "cccccccc-cccc-4ccc-8ccc-ccccccccccc1";
  const o1 = "dddddddd-dddd-4ddd-8ddd-ddddddddddd1";
  const o2 = "dddddddd-dddd-4ddd-8ddd-ddddddddddd2";
  const rules: PaperMarkingSchemeRules = {
    ...emptyMarkingSchemeRules(),
    selection: {
      mode: "required_plus_any",
      requiredQuestionIds: [r1],
      additionalCount: 1,
    },
  };
  const questions = [
    q(r1, 20, 0, false), // required unanswered
    q(o1, 20, 16, true),
    q(o2, 20, 18, true), // better optional; only 1 additional counts
  ];
  const score = scorePaperAttempt(questions, { rules, verified: true, source: "staff" });
  assert.equal(score.attainable, 40);
  assert.equal(score.earned, 18); // 0 required + best optional 18
  assert.equal(score.percentage, 45);
});

test("validateMarkingPoints flags mismatch instead of silent rescale", () => {
  const result = validateMarkingPoints({
    points: [
      { text: "A", marks: 4 },
      { text: "B", marks: 4 },
      { text: "C", marks: 4 },
    ],
    maximum: 6,
  });
  assert.equal(result.mismatch, true);
  assert.equal(result.total, 12);
  assert.ok(result.issues.includes("marks_mismatch"));
  assert.equal(result.ok, false);
});

test("state any two credit cap from stem", () => {
  assert.equal(detectCreditCapFromStem("State any two roles of the IMF.", 1, 2), 2);
  assert.equal(detectCreditCapFromStem("State any two roles of the IMF.", 1, 2), 2);
  const points = validateMarkingPoints({
    points: [
      { text: "A", marks: 1 },
      { text: "B", marks: 1 },
      { text: "C", marks: 1 },
      { text: "D", marks: 1 },
      { text: "E", marks: 1 },
      { text: "F", marks: 1 },
    ],
    maximum: 2,
    creditCap: 2,
  });
  assert.equal(points.mismatch, true);
  assert.equal(points.creditCap, 2);
});

test("resolveSchemeSource never treats missing verification as official WAEC", () => {
  const practice = resolveSchemeSource({
    printedInstructions: null,
    printedMarksFound: false,
    extractedMarksFound: false,
    staffEdited: false,
    verified: false,
  });
  assert.equal(practice.source, "practice");
  assert.equal(practice.practiceFallback, true);

  const printed = resolveSchemeSource({
    printedInstructions: "Answer four questions. Each question carries 20 marks.",
    printedMarksFound: true,
    extractedMarksFound: false,
    staffEdited: false,
    verified: true,
  });
  assert.equal(printed.source, "printed");
  assert.equal(printed.practiceFallback, false);
});
