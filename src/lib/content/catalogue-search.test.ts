import assert from "node:assert/strict";
import { test } from "node:test";

import { searchCatalogue } from "./catalogue-search.ts";
import { GHANA_WASSCE_CATALOGUE } from "./ghana-wassce-catalogue.ts";

const subjects = GHANA_WASSCE_CATALOGUE.map((entry) => ({
  slug: entry.slug,
  name: entry.canonicalName,
  label: entry.canonicalName,
}));

function slugs(query: string) {
  return searchCatalogue(subjects, query).hits.map((hit) => hit.subject.slug);
}

test("ICT matches ICT (Elective) and not Picture Making", () => {
  const found = slugs("ICT");
  assert.deepEqual(found, ["ict-elective"]);
  assert.equal(found.includes("picture-making"), false);
});

test("short tokens do not match buried letters", () => {
  assert.equal(slugs("ga").includes("graphic-design"), false);
  assert.deepEqual(slugs("ga"), ["ga"]);
});

test("Maths finds both Mathematics subjects", () => {
  assert.deepEqual(slugs("Maths"), ["mathematics", "mathematics-elective"]);
});

test("Core maths ranks Mathematics (Core) first", () => {
  assert.equal(slugs("Core maths")[0], "mathematics");
  assert.equal(slugs("Elective maths")[0], "mathematics-elective");
});

test("Accounting finds the accounting subjects only", () => {
  assert.deepEqual(slugs("Accounting"), ["financial-accounting", "principles-of-cost-accounting"]);
});

test("CRS matches Christian Religious Studies", () => {
  assert.deepEqual(slugs("CRS"), ["christian-religious-studies"]);
});

test("biolgy suggests and finds Biology", () => {
  const result = searchCatalogue(subjects, "biolgy");
  assert.deepEqual(
    result.hits.map((hit) => hit.subject.slug),
    ["biology"],
  );
});

test("accented queries match after normalisation", () => {
  const labelled = subjects.map((subject) =>
    subject.slug === "mathematics"
      ? { ...subject, label: "Mathématiques (tronc commun)" }
      : subject.slug === "ict-elective"
        ? { ...subject, label: "TIC (option)" }
        : subject,
  );

  assert.equal(searchCatalogue(labelled, "mathématiques").hits[0]?.subject.slug, "mathematics");
  assert.deepEqual(
    searchCatalogue(labelled, "TIC").hits.map((hit) => hit.subject.slug),
    ["ict-elective"],
  );
});

test("Twi finds both Twi papers", () => {
  assert.deepEqual(slugs("Twi"), ["twi-akuapem", "twi-asante"]);
});

test("empty query keeps catalogue order", () => {
  assert.equal(slugs("").length, 59);
  assert.equal(slugs("")[0], "english-language");
});

test("unmatched short abbreviation has no silent suggestion", () => {
  const result = searchCatalogue(subjects, "zzz");
  assert.equal(result.hits.length, 0);
  assert.equal(result.suggestion, null);
});
