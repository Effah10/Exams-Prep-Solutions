import assert from "node:assert/strict";
import { test } from "node:test";

import {
  GHANA_WASSCE_CATALOGUE,
  mergeGhanaWassceCatalogue,
  sortCatalogueSubjects,
} from "./ghana-wassce-catalogue.ts";

test("Ghana WASSCE catalogue has unique slugs and four cores", () => {
  const slugs = GHANA_WASSCE_CATALOGUE.map((entry) => entry.slug);
  assert.equal(new Set(slugs).size, slugs.length);
  assert.equal(GHANA_WASSCE_CATALOGUE.length, 59);
  assert.equal(GHANA_WASSCE_CATALOGUE.filter((entry) => entry.isCore).length, 4);
  assert.equal(GHANA_WASSCE_CATALOGUE.filter((entry) => !entry.isCore).length, 55);
});

test("merge keeps published learning IDs and does not require electives in the database", () => {
  const merged = mergeGhanaWassceCatalogue([
    { id: "11111111-1111-4111-8111-111111111111", slug: "english-language" },
    { id: "22222222-2222-4222-8222-222222222222", slug: "mathematics" },
    { id: "33333333-3333-4333-8333-333333333333", slug: "integrated-science" },
    { id: "44444444-4444-4444-8444-444444444444", slug: "social-studies" },
  ]);

  assert.equal(merged.length, 59);
  assert.equal(merged.find((row) => row.slug === "mathematics")?.id, "22222222-2222-4222-8222-222222222222");
  assert.equal(merged.find((row) => row.slug === "biology")?.id, "catalogue:biology");
  assert.equal(merged.find((row) => row.slug === "biology")?.hasLearningSubject, false);
  assert.equal(merged.find((row) => row.slug === "english-language")?.hasLearningSubject, true);
});

test("searchable names include Biology, Financial Accounting, Graphic Design and Twi", () => {
  const names = GHANA_WASSCE_CATALOGUE.map((entry) => entry.canonicalName);
  assert.ok(names.includes("Biology"));
  assert.ok(names.includes("Financial Accounting"));
  assert.ok(names.includes("Graphic Design"));
  assert.ok(names.includes("Twi (Akuapem)"));
  assert.ok(names.includes("Twi (Asante)"));
});

test("sort keeps cores first then electives alphabetically", () => {
  const sorted = sortCatalogueSubjects([
    { isCore: false, label: "Biology", slug: "biology" },
    { isCore: true, label: "Social Studies", slug: "social-studies" },
    { isCore: true, label: "English Language", slug: "english-language" },
    { isCore: false, label: "Arabic", slug: "arabic" },
  ]);

  assert.deepEqual(
    sorted.map((row) => row.slug),
    ["english-language", "social-studies", "arabic", "biology"],
  );
});
