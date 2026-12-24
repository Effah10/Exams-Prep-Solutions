import assert from "node:assert/strict";
import test from "node:test";

import {
  formatItemIdentity,
  matchesReviewScope,
  theorySectionKey,
  theorySourceSectionLabel,
} from "./item-identity.ts";

const t = (key: string, values?: Record<string, string | number>) => {
  if (key === "itemIdentityObjective") return `Objective · Q${values?.number}`;
  if (key === "itemIdentityTheory") return `Theory · ${values?.section} · Q${values?.number}`;
  if (key === "itemIdentityTheoryPlain") return `Theory · Q${values?.number}`;
  return key;
};

test("objective identity uses source number", () => {
  const item = {
    itemKind: "objective",
    sourceNumber: 4,
    sequence: 4,
    working: {},
    theory: null,
    theoryExtracted: null,
  } as never;
  assert.equal(formatItemIdentity(item, t), "Objective · Q4");
  assert.equal(matchesReviewScope(item, "objective"), true);
  assert.equal(matchesReviewScope(item, "theory"), false);
});

test("theory identity prefers SECTION A/B from stored section", () => {
  const item = {
    itemKind: "theory",
    sourceNumber: 4,
    sequence: 54,
    working: {},
    theory: { section: "SECTION A — DATA RESPONSE QUESTIONS" },
    theoryExtracted: { section: null },
  } as never;
  assert.equal(theorySourceSectionLabel(item), "SECTION A");
  assert.equal(theorySectionKey(item), "SECTION A");
  assert.equal(formatItemIdentity(item, t), "Theory · SECTION A · Q4");
});

test("theory identity does not repeat a generic Theory section label", () => {
  const item = {
    itemKind: "theory",
    sourceNumber: 1,
    sequence: 42,
    working: {},
    sectionId: "s1",
    theory: { section: null },
    theoryExtracted: { section: null },
  } as never;
  const sections = [{ id: "s1", sourceLabel: "Theory", sourceTitle: null }] as never;
  assert.equal(formatItemIdentity(item, t, sections), "Theory · Q1");
  assert.equal(theorySectionKey(item), "SECTION");
  const named = [{ id: "s1", sourceLabel: "Theory", sourceTitle: "Data response" }] as never;
  assert.equal(formatItemIdentity(item, t, named), "Theory · Data response · Q1");
});
