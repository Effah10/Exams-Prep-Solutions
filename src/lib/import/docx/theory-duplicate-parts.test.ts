import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";

import { extractPaperDocx } from "./index.ts";
import { buildPaperImportPlan } from "../theory-stage.ts";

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
});
