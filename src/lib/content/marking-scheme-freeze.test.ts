import assert from "node:assert/strict";
import test from "node:test";

import {
  emptyMarkingSchemeRules,
  scorePaperAttempt,
  type PaperMarkingSchemeRules,
  type SchemeQuestion,
} from "./marking-scheme.ts";
import { applyScoreBreakdown, parseTheoryAssessmentResult } from "../student/past-papers/parse.ts";

function questions40of50and40of80(): SchemeQuestion[] {
  return [
    ...Array.from({ length: 50 }, (_, i) => ({
      questionId: `10000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      kind: "objective" as const,
      marks: 1,
      awarded: i < 40 ? 1 : 0,
      selected: true,
    })),
    ...Array.from({ length: 4 }, (_, i) => ({
      questionId: `20000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      kind: "theory" as const,
      marks: 20,
      awarded: 10,
      selected: true,
    })),
  ];
}

function weightedRules(objWeight: number, theoryWeight: number): PaperMarkingSchemeRules {
  return {
    ...emptyMarkingSchemeRules(),
    weighting: {
      mode: "components",
      components: [
        { key: "objective", label: "Objective", weightPercent: objWeight, questionKinds: ["objective"] },
        { key: "theory", label: "Theory", weightPercent: theoryWeight, questionKinds: ["theory"] },
      ],
    },
  };
}

test("frozen 40/60 scheme yields 32+30=62 and not raw 80/130", () => {
  const score = scorePaperAttempt(questions40of50and40of80(), {
    rules: weightedRules(40, 60),
    verified: false,
    source: "practice",
  });
  assert.equal(score.percentage, 62);
  assert.equal(score.components[0]!.contribution, 32);
  assert.equal(score.components[1]!.contribution, 30);
  assert.equal(score.earned, 80);
  assert.equal(score.attainable, 130);
  const rawPct = Math.round((10000 * 80) / 130) / 100;
  assert.equal(rawPct, 61.54);
  assert.notEqual(score.percentage, rawPct);
});

test("later 50/50 scheme with the same scores yields 65", () => {
  const score = scorePaperAttempt(questions40of50and40of80(), {
    rules: weightedRules(50, 50),
    verified: false,
    source: "practice",
  });
  assert.equal(score.percentage, 65);
  assert.equal(score.components[0]!.contribution, 40);
  assert.equal(score.components[1]!.contribution, 25);
});

test("results parse prefers weighted breakdown over raw theory percentage", () => {
  const marked = parseTheoryAssessmentResult({
    status: "marked",
    awarded: 40,
    maximum: 80,
    percentage: 50, // raw theory-only %
    assessedAt: "2026-11-26T00:00:00Z",
    scoreBreakdown: {
      weightingMode: "components",
      earned: 80,
      attainable: 130,
      percentage: 62,
      resultLabel: "practicePaperPercentage",
      rawEarned: 80,
      rawAttainable: 130,
      rawPercentage: 61.54,
      components: [
        { key: "objective", label: "Objective", weightPercent: 40, earned: 40, attainable: 50, contribution: 32 },
        { key: "theory", label: "Theory", weightPercent: 60, earned: 40, attainable: 80, contribution: 30 },
      ],
    },
  });
  assert.ok(marked && marked.status === "marked");
  assert.equal(marked.percentage, 62);
  assert.equal(marked.weightingMode, "components");
  assert.equal(marked.components.length, 2);
  assert.equal(marked.components[0]!.contribution, 32);
  assert.equal(marked.components[1]!.contribution, 30);
  assert.equal(marked.rawPercentage, 61.54);

  const applied = applyScoreBreakdown(
    {
      status: "marked",
      awarded: 40,
      maximum: 80,
      percentage: 50,
      assessedAt: null,
      resultLabel: "practicePaperPercentage",
      weightingMode: "unweighted",
      components: [],
      rawEarned: null,
      rawAttainable: null,
      rawPercentage: null,
    },
    {
      weightingMode: "components",
      percentage: 62,
      earned: 80,
      attainable: 130,
      rawEarned: 80,
      rawAttainable: 130,
      rawPercentage: 61.54,
      components: [
        { key: "objective", label: "Objective", weightPercent: 40, earned: 40, attainable: 50, contribution: 32 },
        { key: "theory", label: "Theory", weightPercent: 60, earned: 40, attainable: 80, contribution: 30 },
      ],
    },
  );
  assert.equal(applied.status === "marked" && applied.percentage, 62);
  assert.equal(applied.status === "marked" && applied.components.length, 2);
});
