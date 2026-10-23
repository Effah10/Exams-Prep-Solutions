import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { TUTOR_MATH_TERMS, TUTOR_STOP_WORDS } from "./limits.ts";
import { compareRetrievalEval } from "./retrieval-eval.ts";
import { clipPassage, tutorTokens } from "./retrieve.ts";

test("the revised token rules are in migration 063 and 053 stays the old rule", () => {
  const current = fs.readFileSync(
    path.join(process.cwd(), "supabase", "migrations", "20261022220000_063_tutor_retrieval_quality.sql"),
    "utf8",
  );
  const original = fs.readFileSync(
    path.join(process.cwd(), "supabase", "migrations", "20261021120000_053_tutor_knowledge.sql"),
    "utf8",
  );
  for (const word of TUTOR_STOP_WORDS) assert.match(current, new RegExp(`'${word}'`));
  for (const term of TUTOR_MATH_TERMS) assert.match(current, new RegExp(`'${term}'`));
  assert.match(original, /char_length\(token\) >= 3/);
  assert.match(original, /left\(match\.body_text, 700\)/);
  assert.match(current, /tutor_knowledge_excerpt/);
  assert.deepEqual(tutorTokens("the plants and food"), ["food", "plant", "plants"]);
  assert.deepEqual(tutorTokens("x^2 and pi"), ["pi", "x2"]);
});

test("revised retrieval improves the evaluation set and still misses a real paraphrase", () => {
  const report = compareRetrievalEval();
  const row = (id: string) => {
    const found = report.find((item) => item.id === id);
    assert.ok(found, id);
    return found;
  };

  for (const id of ["exact", "unrelated", "wrong-country", "wrong-level", "withdrawn", "draft", "syllabus-not-teaching", "objectives-use-syllabus", "teaching-not-syllabus"]) {
    assert.equal(row(id).baselineHolds, true, id);
    assert.equal(row(id).revisedHolds, true, id);
  }

  for (const id of ["plural", "math-pi", "math-power", "terminology", "excerpt", "excerpt-pi", "excerpt-power", "excerpt-superscript", "excerpt-plural", "excerpt-heading"]) {
    assert.equal(row(id).baselineHolds, false, `${id} baseline`);
    assert.equal(row(id).revisedHolds, true, `${id} revised`);
  }

  assert.equal(row("paraphrase").baselineHolds, true);
  assert.equal(row("paraphrase").revisedHolds, true);
});

test("an excerpt uses the complete token rather than an earlier substring", () => {
  const pad = "padding ".repeat(120);
  const pi = clipPassage(`TOPIC_DECOY topic begins this section. ${pad}REAL_PI uses pi here.`, ["pi"]);
  assert.equal(pi.text.includes("REAL_PI"), true);
  assert.equal(pi.text.includes(" pi "), true);
  assert.equal(pi.text.includes("TOPIC_DECOY"), false);
  assert.ok(pi.text.length <= 700);
  assert.equal(pi.truncated, true);

  const power = clipPassage(`X20_DECOY x20 begins this section. ${pad}REAL_POWER shows x^2 now.`, ["x2"]);
  assert.equal(power.text.includes("x^2"), true);
  assert.equal(power.text.includes("REAL_POWER"), true);
  assert.equal(power.text.includes("X20_DECOY"), false);
  assert.ok(power.text.length <= 700);

  const superscript = clipPassage(`X20_DECOY x20 begins this section. ${pad}REAL_SUPER shows x² now.`, ["x2"]);
  assert.equal(superscript.text.includes("x²"), true);
  assert.equal(superscript.text.includes("REAL_SUPER"), true);
  assert.equal(superscript.text.includes("X20_DECOY"), false);

  const plural = clipPassage(`PLANTATION_DECOY plantation begins this section. ${pad}REAL_PLURAL many plants grow.`, ["plant"]);
  assert.equal(plural.text.includes("plants"), true);
  assert.equal(plural.text.includes("REAL_PLURAL"), true);
  assert.equal(plural.text.includes("PLANTATION_DECOY"), false);

  const heading = clipPassage(`OPENING_FILLER ${pad}LATE_SHOULD_STAY_OUT`, ["discriminant"]);
  assert.equal(heading.text.startsWith("OPENING_FILLER"), true);
  assert.equal(heading.text.includes("LATE_SHOULD_STAY_OUT"), false);
  assert.equal(heading.text.length, 700);
  assert.equal(heading.truncated, true);
});
