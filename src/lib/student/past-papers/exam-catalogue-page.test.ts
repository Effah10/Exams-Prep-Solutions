import assert from "node:assert/strict";
import test from "node:test";

import {
  buildExamCataloguePage,
  catalogueEntrySession,
  paginationItems,
  parseExamCatalogueQuery,
} from "./exam-catalogue-page.ts";
import { buildExamCatalogueEntries, type StudentExamPaperWithMatch } from "./full-exam-pairing.ts";

function paper(
  partial: Partial<StudentExamPaperWithMatch> & Pick<StudentExamPaperWithMatch, "id" | "paperType">,
): StudentExamPaperWithMatch {
  return {
    title: null,
    year: 2024,
    paperNumber: "1",
    durationMinutes: 60,
    instructions: null,
    questionCount: 50,
    answerCount: null,
    totalMarks: null,
    startable: true,
    reason: null,
    subjectId: "science",
    subjectName: "Integrated Science",
    subjectSlug: "integrated-science",
    resumeAttemptId: null,
    examBody: "WAEC",
    examination: "WASSCE",
    session: "may_june",
    countryCode: "GH",
    ...partial,
  };
}

const query = (raw: Record<string, string> = {}) => parseExamCatalogueQuery(raw);

test("May/June and Nov/Dec papers for the same subject and year never combine", () => {
  const papers = [
    paper({ id: "mj-obj", paperType: "objective" }),
    paper({ id: "mj-th", paperType: "theory", paperNumber: "2" }),
    paper({ id: "nd-obj", paperType: "objective", session: "nov_dec" }),
    paper({ id: "nd-th", paperType: "theory", paperNumber: "2", session: "nov_dec" }),
  ];
  const entries = buildExamCatalogueEntries(papers);
  assert.equal(entries.length, 2);
  for (const entry of entries) {
    assert.equal(entry.kind, "full_exam");
    if (entry.kind !== "full_exam") continue;
    assert.equal(entry.objective.session, entry.theory.session);
  }
});

test("staff pairs across different sessions are ignored", () => {
  const papers = [
    paper({ id: "mj-obj", paperType: "objective" }),
    paper({ id: "nd-th", paperType: "theory", session: "nov_dec" }),
  ];
  const entries = buildExamCatalogueEntries(papers, [{ id: "pair", objectivePaperId: "mj-obj", theoryPaperId: "nd-th" }]);
  assert.deepEqual(
    entries.map((entry) => entry.kind),
    ["single", "single"],
  );
});

test("custom and unknown-session papers stay separate from WASSCE sittings", () => {
  const papers = [
    paper({ id: "custom-obj", paperType: "objective", session: "custom" }),
    paper({ id: "mj-th", paperType: "theory" }),
    paper({ id: "legacy-obj", paperType: "objective", session: null }),
  ];
  const entries = buildExamCatalogueEntries(papers);
  assert.equal(entries.filter((entry) => entry.kind === "full_exam").length, 0);
  assert.deepEqual(entries.map(catalogueEntrySession).sort(), ["custom", "may_june", null].sort());
});

test("session filter combines with type and counts groups per session", () => {
  const papers = [
    paper({ id: "mj-obj", paperType: "objective" }),
    paper({ id: "mj-th", paperType: "theory", paperNumber: "2" }),
    paper({ id: "nd-obj", paperType: "objective", session: "nov_dec" }),
    paper({ id: "custom", paperType: "objective", session: "custom", subjectName: "Mathematics", subjectSlug: "maths", subjectId: "maths" }),
    paper({ id: "legacy", paperType: "objective", session: null, year: 2019 }),
  ];
  const all = buildExamCataloguePage(papers, [], query());
  assert.equal(all.total, 4);
  assert.deepEqual(all.sessionCounts, { "": 4, may_june: 1, nov_dec: 1, custom: 1, unspecified: 1 });
  const { "": allCount, ...pills } = all.sessionCounts;
  assert.equal(Object.values(pills).reduce((sum, count) => sum + count, 0), allCount);

  const unspecified = buildExamCataloguePage(papers, [], query({ session: "unspecified" }));
  assert.deepEqual(unspecified.entries.map((entry) => (entry.kind === "full_exam" || entry.kind === "component_exam" ? entry.key : entry.paper.id)), ["legacy"]);
  assert.equal(parseExamCatalogueQuery({ session: "unspecified" }).session, "unspecified");

  const novDec = buildExamCataloguePage(papers, [], query({ session: "nov_dec" }));
  assert.deepEqual(novDec.entries.map((entry) => (entry.kind === "full_exam" || entry.kind === "component_exam" ? entry.key : entry.paper.id)), ["nd-obj"]);

  // The May/June pair is one Full exam card. Objective filtering still offers that sitting for objective practice.
  assert.equal(buildExamCataloguePage(papers, [], query({ session: "may_june", type: "objective" })).total, 1);
  const fullMayJune = buildExamCataloguePage(papers, [], query({ session: "may_june", type: "full" }));
  assert.equal(fullMayJune.total, 1);
  assert.equal(fullMayJune.entries[0]?.kind, "full_exam");
  assert.equal(buildExamCataloguePage(papers, [], query({ type: "objective" })).total, 4);

  const maths = buildExamCataloguePage(papers, [], query({ subject: "maths", session: "custom" }));
  assert.equal(maths.total, 1);
  assert.equal(buildExamCataloguePage(papers, [], query({ subject: "maths", session: "nov_dec" })).total, 0);
});

test("mixed papers are Full exam cards and old Mixed links still filter them", () => {
  const papers = [
    paper({ id: "mixed", paperType: "mixed", objectiveCount: 50, theoryCount: 6 }),
    paper({ id: "obj", paperType: "objective", session: "nov_dec" }),
  ];
  assert.equal(parseExamCatalogueQuery({ type: "mixed" }).type, "full");
  const full = buildExamCataloguePage(papers, [], query({ type: "mixed" }));
  assert.deepEqual(full.entries.map((entry) => entry.kind), ["mixed"]);
  assert.equal(buildExamCataloguePage(papers, [], query({ type: "theory" })).total, 0);
});

test("pagination works on catalogue groups and clamps out-of-range pages", () => {
  const papers: StudentExamPaperWithMatch[] = [];
  for (let year = 2000; year < 2014; year += 1) {
    papers.push(paper({ id: `o-${year}`, paperType: "objective", year }));
    papers.push(paper({ id: `t-${year}`, paperType: "theory", year, paperNumber: "2" }));
  }
  const first = buildExamCataloguePage(papers, [], query());
  assert.equal(first.total, 14);
  assert.equal(first.totalPages, 2);
  assert.equal(first.entries.length, 12);
  assert.deepEqual([first.from, first.to], [1, 12]);
  assert.equal(first.entries[0]?.kind === "full_exam" ? first.entries[0].year : 0, 2013);

  const second = buildExamCataloguePage(papers, [], query({ page: "2" }));
  assert.deepEqual([second.from, second.to, second.entries.length], [13, 14, 2]);

  const beyond = buildExamCataloguePage(papers, [], query({ page: "9" }));
  assert.equal(beyond.page, 2);

  const oldest = buildExamCataloguePage(papers, [], query({ sort: "oldest" }));
  assert.equal(oldest.entries[0]?.kind === "full_exam" ? oldest.entries[0].year : 0, 2000);
});

test("newest sort puts Nov/Dec after May/June within a year in reverse order", () => {
  const papers = [
    paper({ id: "mj", paperType: "objective" }),
    paper({ id: "nd", paperType: "objective", session: "nov_dec" }),
  ];
  const ids = (sort: string, dir?: string) =>
    buildExamCataloguePage(papers, [], query({ sort, dir: dir ?? "" })).entries.map((entry) => (entry.kind === "single" ? entry.paper.id : ""));
  assert.deepEqual(ids("year", "desc"), ["nd", "mj"]);
  assert.deepEqual(ids("year", "asc"), ["mj", "nd"]);
  assert.deepEqual(ids("newest"), ["nd", "mj"]);
  assert.deepEqual(ids("oldest"), ["mj", "nd"]);
});

test("recently published sorting uses publication time rather than examination year", () => {
  const papers = [
    paper({ id: "old-year", paperType: "objective", year: 2025, publishedAt: "2024-01-01T00:00:00Z" }),
    paper({ id: "new-publish", paperType: "theory", year: 2016, paperNumber: "2", publishedAt: "2026-12-01T00:00:00Z" }),
  ];
  const published = buildExamCataloguePage(papers, [], query({ sort: "published", dir: "desc" }));
  assert.equal(published.entries[0]?.kind === "single" ? published.entries[0].paper.id : "", "new-publish");
  const byYear = buildExamCataloguePage(papers, [], query({ sort: "year", dir: "desc" }));
  assert.equal(byYear.entries[0]?.kind === "single" ? byYear.entries[0].paper.id : "", "old-year");
});

test("subject sorting works in both directions", () => {
  const papers = [
    paper({ id: "eng", paperType: "objective", subjectName: "English Language", subjectSlug: "english-language" }),
    paper({ id: "soc", paperType: "objective", subjectName: "Social Studies", subjectSlug: "social-studies" }),
  ];
  const asc = buildExamCataloguePage(papers, [], query({ sort: "subject", dir: "asc" }));
  const desc = buildExamCataloguePage(papers, [], query({ sort: "subject", dir: "desc" }));
  assert.equal(asc.entries[0]?.kind === "single" ? asc.entries[0].paper.subjectName : "", "English Language");
  assert.equal(desc.entries[0]?.kind === "single" ? desc.entries[0].paper.subjectName : "", "Social Studies");
});

test("query parsing rejects unknown values", () => {
  assert.deepEqual(parseExamCatalogueQuery({ type: "essay", session: "summer", sort: "random", page: "-3", year: "24" }), {
    subject: "",
    year: "",
    type: "",
    session: "",
    q: "",
    sort: "published",
    direction: "desc",
    page: 1,
  });
});

test("pagination items show first, last and neighbours with gaps", () => {
  assert.deepEqual(paginationItems(1, 1), [1]);
  assert.deepEqual(paginationItems(1, 3), [1, 2, 3]);
  assert.deepEqual(paginationItems(5, 10), [1, null, 4, 5, 6, null, 10]);
  assert.deepEqual(paginationItems(10, 10), [1, null, 9, 10]);
});
