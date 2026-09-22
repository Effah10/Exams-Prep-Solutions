import assert from "node:assert/strict";
import test from "node:test";

import {
  buildSharedStudentCatalogue,
  sharedCatalogueDashboardPreview,
} from "./subjects-catalogue.ts";

const WAEC_COUNTRIES = ["GH", "NG", "SL", "LR", "GM"] as const;

const published = [
  { id: "learn-english", slug: "english-language" },
  { id: "learn-maths", slug: "mathematics" },
];

test("all WAEC countries receive the same shared Ghana catalogue slugs", () => {
  const catalogues = WAEC_COUNTRIES.map((code) => buildSharedStudentCatalogue(code, published));
  const referenceSlugs = catalogues[0]!.subjects.map((subject) => subject.slug);

  for (const catalogue of catalogues) {
    assert.equal(catalogue.catalogueSource, "ghana-wassce");
    assert.equal(catalogue.supportsCoreElectiveFilter, true);
    assert.deepEqual(
      catalogue.subjects.map((subject) => subject.slug),
      referenceSlugs,
    );
  }

  assert.ok(referenceSlugs.includes("english-language"));
  assert.ok(referenceSlugs.includes("biology"));
});

test("profile countryCode is preserved and not rewritten to GH", () => {
  for (const code of WAEC_COUNTRIES) {
    const catalogue = buildSharedStudentCatalogue(code, published);
    assert.equal(catalogue.countryCode, code);
  }
});

test("dashboard preview uses the same core subjects for every country", () => {
  const previews = WAEC_COUNTRIES.map((code) => {
    const { subjects } = buildSharedStudentCatalogue(code, published);
    return sharedCatalogueDashboardPreview(subjects);
  });

  const reference = previews[0]!.map((subject) => subject.slug);
  for (const preview of previews) {
    assert.deepEqual(
      preview.map((subject) => subject.slug),
      reference,
    );
    assert.ok(preview.every((subject) => subject.isCore));
    assert.ok(preview.length <= 4);
  }
});

test("catalogue entries can exist without a published learning subject", () => {
  const { subjects } = buildSharedStudentCatalogue("NG", []);
  const elective = subjects.find((subject) => !subject.hasLearningSubject);
  assert.ok(elective);
  assert.equal(elective.hasLearningSubject, false);
});
