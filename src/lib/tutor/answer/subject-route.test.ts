import assert from "node:assert/strict";
import { test } from "node:test";

import {
  authorizeTutorSubjectSelection,
  filterTutorRoutableSubjects,
  isTutorAutoSubjectSelection,
  resolveTutorSubjectSelection,
  routeTutorSubject,
  type TutorRoutableSubject,
} from "./subject-route.ts";

const ENGLISH: TutorRoutableSubject = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "english-language",
  name: "English Language",
};
const MATHS: TutorRoutableSubject = {
  id: "22222222-2222-4222-8222-222222222222",
  slug: "mathematics",
  name: "Mathematics",
};
const SCIENCE: TutorRoutableSubject = {
  id: "33333333-3333-4333-8333-333333333333",
  slug: "integrated-science",
  name: "Integrated Science",
};
const SOCIAL: TutorRoutableSubject = {
  id: "44444444-4444-4444-8444-444444444444",
  slug: "social-studies",
  name: "Social Studies",
};
const PERMITTED = [ENGLISH, MATHS, SCIENCE, SOCIAL];

test("auto sentinel treats empty and auto as auto-detect", () => {
  assert.equal(isTutorAutoSubjectSelection(""), true);
  assert.equal(isTutorAutoSubjectSelection("auto"), true);
  assert.equal(isTutorAutoSubjectSelection("AUTO"), true);
  assert.equal(isTutorAutoSubjectSelection(null), true);
  assert.equal(isTutorAutoSubjectSelection(ENGLISH.id), false);
});

test("filter keeps catalogue subjects and drops unknown slugs", () => {
  const french = { id: "99999999-9999-4999-8999-999999999999", slug: "french", name: "French" };
  const filtered = filterTutorRoutableSubjects([
    ...PERMITTED,
    french,
    { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", slug: "not-a-wassce-subject", name: "Other" },
  ]);
  assert.deepEqual(
    filtered.map((row) => row.slug),
    ["english-language", "mathematics", "integrated-science", "social-studies", "french"],
  );
});

test("Economics and Chemistry resolve when permitted and stay isolated from cores", () => {
  const economics = { id: "55555555-5555-4555-8555-555555555555", slug: "economics", name: "Economics" };
  const chemistry = { id: "66666666-6666-4666-8666-666666666666", slug: "chemistry", name: "Chemistry" };
  const expanded = [...PERMITTED, economics, chemistry];
  const econ = routeTutorSubject({ question: "Explain demand and supply elasticity in Economics", permitted: expanded });
  assert.equal(econ.kind, "resolved");
  if (econ.kind === "resolved") assert.equal(econ.subject.slug, "economics");
  const chem = routeTutorSubject({ question: "Define mole and stoichiometry in Chemistry", permitted: expanded });
  assert.equal(chem.kind, "resolved");
  if (chem.kind === "resolved") assert.equal(chem.subject.slug, "chemistry");
});

test("Core and Elective Mathematics stay distinct", () => {
  const elective = {
    id: "77777777-7777-4777-8777-777777777777",
    slug: "mathematics-elective",
    name: "Mathematics (Elective)",
  };
  const expanded = [...PERMITTED, elective];
  const core = routeTutorSubject({ question: "Solve the quadratic equation x² − 5x + 6 = 0", permitted: expanded });
  assert.equal(core.kind, "resolved");
  if (core.kind === "resolved") assert.equal(core.subject.slug, "mathematics");
  const addMaths = routeTutorSubject({ question: "Explain Additional Mathematics binomial theorem", permitted: expanded });
  assert.equal(addMaths.kind, "resolved");
  if (addMaths.kind === "resolved") assert.equal(addMaths.subject.slug, "mathematics-elective");
});

test("clear English questions resolve, including paraphrases", () => {
  for (const question of [
    "Explain the nearer subject rule for either/or and neither/nor",
    "How does subject–verb concord work with neither nor?",
    "What is grammar concord in English essays?",
  ]) {
    const routed = routeTutorSubject({ question, permitted: PERMITTED });
    assert.equal(routed.kind, "resolved");
    if (routed.kind === "resolved") assert.equal(routed.subject.slug, "english-language");
  }
});

test("clear Mathematics, Science and Social Studies questions resolve", () => {
  const cases: { question: string; slug: string }[] = [
    { question: "Solve the quadratic equation x² − 5x + 6 = 0", slug: "mathematics" },
    { question: "How do I expand algebraic fractions?", slug: "mathematics" },
    { question: "Explain photosynthesis in green plants", slug: "integrated-science" },
    { question: "What happens during aerobic respiration?", slug: "integrated-science" },
    { question: "What is democracy in Social Studies?", slug: "social-studies" },
    { question: "Explain citizenship rights and responsibilities", slug: "social-studies" },
  ];
  for (const item of cases) {
    const routed = routeTutorSubject({ question: item.question, permitted: PERMITTED });
    assert.equal(routed.kind, "resolved", item.question);
    if (routed.kind === "resolved") assert.equal(routed.subject.slug, item.slug, item.question);
  }
});

test("ambiguous weak terms such as power ask the student to choose", () => {
  const routed = routeTutorSubject({ question: "Explain power", permitted: PERMITTED });
  assert.equal(routed.kind, "ambiguous");
  if (routed.kind === "ambiguous") {
    assert.ok(routed.candidates.length >= 2);
    assert.ok(routed.candidates.some((row) => row.slug === "mathematics"));
    assert.ok(routed.candidates.some((row) => row.slug === "integrated-science"));
    assert.ok(routed.candidates.some((row) => row.slug === "social-studies"));
  }
});

test("common mathematics notation and equation requests resolve to Mathematics", () => {
  for (const question of [
    "Solve 2x + 5 = 13.",
    "Solve 2x+5=13",
    "Find y if 3y - 4 = 11",
    "Evaluate 12 × 4 + 7",
    "Simplify 2a + 3a = ?",
    "Solve for x: x/2 = 9",
  ]) {
    const routed = routeTutorSubject({ question, permitted: PERMITTED });
    assert.equal(routed.kind, "resolved", question);
    if (routed.kind === "resolved") assert.equal(routed.subject.slug, "mathematics", question);
  }
});

test("bare solve without maths notation is not forced into Mathematics", () => {
  const routed = routeTutorSubject({
    question: "How can citizens solve conflict in the community?",
    permitted: PERMITTED,
  });
  assert.notEqual(routed.kind === "resolved" && routed.subject.slug === "mathematics", true);
});

test("uncertain topic questions ask among permitted subjects instead of unsupported", () => {
  const routed = routeTutorSubject({
    question: "What should I revise first today?",
    permitted: PERMITTED,
  });
  assert.equal(routed.kind, "ambiguous");
  if (routed.kind === "ambiguous") {
    assert.equal(routed.candidates.length, 4);
  }
});

test("mixed-subject questions ask which part to address first", () => {
  const routed = routeTutorSubject({
    question: "Explain photosynthesis and quadratic equations",
    permitted: PERMITTED,
  });
  assert.equal(routed.kind, "mixed");
  if (routed.kind === "mixed") {
    assert.ok(routed.candidates.some((row) => row.slug === "integrated-science"));
    assert.ok(routed.candidates.some((row) => row.slug === "mathematics"));
  }
});

test("unsupported subjects are not forced into a core subject", () => {
  const routed = routeTutorSubject({
    question: "Explain French irregular verbs in the passé composé",
    permitted: PERMITTED,
  });
  assert.equal(routed.kind, "unsupported");
});

test("missing teaching notes cannot switch subject: routing ignores corpora", () => {
  // Only Social Studies has notes in an imagined corpus — routing still uses question text.
  const routed = routeTutorSubject({
    question: "Explain the nearer subject rule for neither nor",
    permitted: [SOCIAL, ENGLISH],
  });
  assert.equal(routed.kind, "resolved");
  if (routed.kind === "resolved") assert.equal(routed.subject.slug, "english-language");
});

test("manual override authorizes permitted ids and rejects strangers", () => {
  const ok = authorizeTutorSubjectSelection({ subjectId: MATHS.id, permitted: PERMITTED });
  assert.equal(ok.kind, "resolved");
  if (ok.kind === "resolved") assert.equal(ok.subject.id, MATHS.id);

  const bad = authorizeTutorSubjectSelection({
    subjectId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    permitted: PERMITTED,
  });
  assert.equal(bad.kind, "unauthorized");
});

test("resolveTutorSubjectSelection respects auto versus manual", () => {
  const auto = resolveTutorSubjectSelection({
    question: "Explain photosynthesis",
    subjectId: "auto",
    permitted: PERMITTED,
  });
  assert.equal(auto.kind, "resolved");
  if (auto.kind === "resolved") assert.equal(auto.subject.slug, "integrated-science");

  const manual = resolveTutorSubjectSelection({
    question: "Explain photosynthesis",
    subjectId: MATHS.id,
    permitted: PERMITTED,
  });
  assert.equal(manual.kind, "resolved");
  if (manual.kind === "resolved") assert.equal(manual.subject.id, MATHS.id);
});
