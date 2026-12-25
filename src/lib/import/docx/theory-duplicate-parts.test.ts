import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";

import { extractPaperDocx } from "./index.ts";
import { buildPaperImportPlan } from "../theory-stage.ts";
import { isLabelOnlyPrompt, theoryDisplayStem, theoryPartPrompt } from "../../content/theory-display.ts";

const CASE_A =
  "C:/Users/Effah/Downloads/EXAMS PREP QUESTIONS/SOCIAL STUDIES/2023 WASSCE Theory-EDITED.docx";
const CASE_B_Q =
  "C:/Users/Effah/Downloads/EXAMS PREP QUESTIONS/Integrated Science/WASSCE 2021/2021 june Questions.docx";

function siblingKeys(parts: { label: string; stableKey: string; parts?: unknown[] }[]) {
  return parts.map((part) => part.stableKey);
}

function assertUniqueSiblingKeys(plan: ReturnType<typeof buildPaperImportPlan>) {
  for (const item of plan.theoryItems) {
    const keys = siblingKeys(item.extracted.parts);
    assert.equal(keys.length, new Set(keys).size, `Q${item.sourceNumber} duplicate keys: ${keys.join(",")}`);
    const labels = item.extracted.parts.map((part) => part.label.toLowerCase());
    assert.equal(labels.length, new Set(labels).size, `Q${item.sourceNumber} duplicate labels: ${labels.join(",")}`);
  }
}

test("Case A Social Studies theory remaps duplicate letter parts before staging", () => {
  if (!fs.existsSync(CASE_A)) {
    // Fixture not on this machine — skip without failing CI.
    return;
  }
  const extracted = extractPaperDocx(new Uint8Array(fs.readFileSync(CASE_A)));
  assert.equal(extracted.status, "ok");
  if (extracted.status !== "ok") return;
  const plan = buildPaperImportPlan(extracted.result);
  assertUniqueSiblingKeys(plan);
  assert.equal(plan.theoryItems.length, 9);
});

test("Case B Integrated Science questions keep unique sibling keys including Greek subparts", () => {
  if (!fs.existsSync(CASE_B_Q)) return;
  const extracted = extractPaperDocx(new Uint8Array(fs.readFileSync(CASE_B_Q)));
  assert.equal(extracted.status, "ok");
  if (extracted.status !== "ok") return;
  const plan = buildPaperImportPlan(extracted.result);
  assertUniqueSiblingKeys(plan);
  const q1 = plan.theoryItems.find((item) => item.sourceNumber === 1);
  assert.ok(q1);
  const greek = JSON.stringify(q1?.extracted);
  assert.match(greek, /"stableKey":"a\/ii\/alpha"/);
  assert.match(greek, /"label":"α"/);
  // "(α) Mendeleev; (β)Linnaeus; (γ)Aristotle" on one line gives three answerable subparts.
  assert.match(greek, /"stableKey":"a\/ii\/beta","label":"β","prompt":"Linnaeus;?"/);
  assert.match(greek, /"stableKey":"a\/ii\/gamma","label":"γ","prompt":"Aristotle"/);
});

type StagedPart = { label: string; prompt: string; parts?: StagedPart[] };

function flattenParts(parts: StagedPart[]): StagedPart[] {
  return parts.flatMap((part) => [part, ...flattenParts(part.parts ?? [])]);
}

/** Text a student actually sees: the display stem plus every shown part prompt. */
function shownText(item: { extracted: { prompt: string; parts: StagedPart[] } }) {
  const parts = flattenParts(item.extracted.parts);
  const stem = theoryDisplayStem(item.extracted.prompt, parts);
  const prompts = parts.map((part) => theoryPartPrompt(part.label, part.prompt)).filter(Boolean);
  return { stem, prompts, parts };
}

function assertEachPromptShownOnce(sourceNumber: number, item: Parameters<typeof shownText>[0]) {
  const { stem, prompts, parts } = shownText(item);
  const norm = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();
  for (const prompt of prompts) {
    if (norm(prompt).length < 12) continue;
    const appearances = prompts.filter((other) => norm(other) === norm(prompt)).length + (norm(stem.stem).includes(norm(prompt)) ? 1 : 0);
    assert.equal(appearances, 1, `Q${sourceNumber} shows "${prompt.slice(0, 60)}" ${appearances} times`);
  }
  for (const part of parts) {
    if (!theoryPartPrompt(part.label, part.prompt)) continue;
    assert.ok(!isLabelOnlyPrompt(part.label, part.prompt), `Q${sourceNumber} (${part.label}) repeats its label as prompt`);
  }
}

test("Social Studies 2023 Q6 and Integrated Science 2021 Q1 show each label and prompt once", () => {
  const cases: [string, number][] = [[CASE_A, 6], [CASE_B_Q, 1]];
  for (const [file, number] of cases) {
    if (!fs.existsSync(file)) continue;
    const extracted = extractPaperDocx(new Uint8Array(fs.readFileSync(file)));
    assert.equal(extracted.status, "ok");
    if (extracted.status !== "ok") continue;
    const plan = buildPaperImportPlan(extracted.result);
    const item = plan.theoryItems.find((entry) => entry.sourceNumber === number);
    assert.ok(item, `Q${number} missing`);
    assertEachPromptShownOnce(number, item as unknown as Parameters<typeof shownText>[0]);
  }
});
