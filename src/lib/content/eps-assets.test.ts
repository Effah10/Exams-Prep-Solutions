import assert from "node:assert/strict";
import test from "node:test";

import {
  appendQuestionFigure,
  collectEpsAssetPaths,
  listQuestionFigures,
  replaceQuestionFigureAt,
  stripQuestionFigureLines,
  updateQuestionFigureAlt,
  withPreservedQuestionFigures,
} from "./eps-assets.ts";

const PATH = "11111111-1111-4111-8111-111111111111/assets/editor/circuit.png";

test("collectEpsAssetPaths keeps question-bank editor paths", () => {
  const text = `Stem\n\n![Circuit](eps-asset:${PATH})\n`;
  assert.deepEqual(collectEpsAssetPaths(text), [PATH]);
});

test("listQuestionFigures splits prompt and explanation figures", () => {
  const questionText = `Prompt\n\n![Circuit](eps-asset:${PATH})`;
  const explanation = `Working\n\n![Steps](eps-asset:22222222-2222-4222-8222-222222222222/assets/editor/steps.png)`;
  const figures = listQuestionFigures({
    questionText,
    explanation,
    modelAnswer: "",
    questionType: "objective",
  });
  assert.equal(figures.length, 2);
  assert.equal(figures[0].placement, "question");
  assert.equal(figures[0].alt, "Circuit");
  assert.equal(figures[1].placement, "explanation");
  assert.equal(figures[1].alt, "Steps");
});

test("append replace and alt helpers keep other text intact", () => {
  const started = appendQuestionFigure("The diagram below.", "Circuit", PATH);
  assert.match(started, /The diagram below\.\n\n!\[Circuit\]\(eps-asset:/);
  const figures = listQuestionFigures({
    questionText: started,
    explanation: "",
    modelAnswer: "",
    questionType: "objective",
  });
  const renamed = updateQuestionFigureAlt(started, figures[0].lineIndex, "Parallel circuit");
  assert.match(renamed, /!\[Parallel circuit\]\(eps-asset:/);
  const cleared = replaceQuestionFigureAt(renamed, figures[0].lineIndex, null);
  assert.equal(cleared.includes("eps-asset:"), false);
  assert.match(cleared, /The diagram below\./);
});

test("strip and preserve keep figure markers out of the body editor", () => {
  const stored = `Stem line\n\n![Circuit](eps-asset:${PATH})\n\nMore text`;
  assert.equal(stripQuestionFigureLines(stored), "Stem line\n\nMore text");
  const edited = withPreservedQuestionFigures(stored, "Stem line\n\nUpdated stem");
  assert.equal(edited, `Stem line\n\nUpdated stem\n\n![Circuit](eps-asset:${PATH})`);
});
