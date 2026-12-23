import assert from "node:assert/strict";
import test from "node:test";

import {
  examPaperMatchesSearch,
  filterExamPapersBySearch,
  pageLinks,
  paginateItems,
  tokenizeExamPaperSearch,
} from "./exam-paper-search.ts";

const papers = [
  {
    id: "1",
    subjectName: "Social Studies",
    title: "WASSCE Social Studies",
    year: 2022,
    paperType: "theory",
    paperNumber: "2",
  },
  {
    id: "2",
    subjectName: "Social Studies",
    title: "WASSCE Social Studies",
    year: 2022,
    paperType: "objective",
    paperNumber: "1",
  },
  {
    id: "3",
    subjectName: "Integrated Science",
    title: "Integrated Science",
    year: 2025,
    paperType: "objective",
    paperNumber: "1",
  },
];

test("tokenizeExamPaperSearch collapses spaces and lowercases", () => {
  assert.deepEqual(tokenizeExamPaperSearch("  Social   2022 "), ["social", "2022"]);
});

test("multi-word search matches across fields in any order", () => {
  assert.equal(examPaperMatchesSearch(papers[0], "social"), true);
  assert.equal(examPaperMatchesSearch(papers[0], "social 2022"), true);
  assert.equal(examPaperMatchesSearch(papers[0], "2022 social"), true);
  assert.equal(examPaperMatchesSearch(papers[0], "theory 2022"), true);
  assert.equal(examPaperMatchesSearch(papers[0], "science"), false);

  const social = filterExamPapersBySearch(papers, "social");
  assert.equal(social.length, 2);
  const orderedA = filterExamPapersBySearch(papers, "social 2022").map((p) => p.id);
  const orderedB = filterExamPapersBySearch(papers, "2022 social").map((p) => p.id);
  assert.deepEqual(orderedA, orderedB);
  assert.deepEqual(orderedA, ["1", "2"]);
});

test("paginateItems clamps the page and slices after filtering", () => {
  const page = paginateItems(papers, 1, 2);
  assert.equal(page.total, 3);
  assert.equal(page.totalPages, 2);
  assert.equal(page.items.length, 2);
  assert.equal(paginateItems(papers, 99, 2).page, 2);
});

test("pageLinks shows first, last and neighbours with gaps", () => {
  assert.deepEqual(pageLinks(1, 1), [1]);
  assert.deepEqual(pageLinks(2, 4), [1, 2, 3, 4]);
  assert.deepEqual(pageLinks(1, 20), [1, 2, 3, 4, "gap", 20]);
  assert.deepEqual(pageLinks(10, 20), [1, "gap", 9, 10, 11, "gap", 20]);
  assert.deepEqual(pageLinks(20, 20), [1, "gap", 17, 18, 19, 20]);
  assert.deepEqual(pageLinks(4, 20), [1, 2, 3, 4, 5, "gap", 20]);
});
