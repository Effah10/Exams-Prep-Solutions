import assert from "node:assert/strict";
import test from "node:test";

import { mockCountChoices, mockPoolsForSubject, type MockPools, type MockSubject } from "./mock/types.ts";

const empty: MockPools = {
  mixed: 0,
  easy: 0,
  standard: 0,
  challenging: 0,
  sourceYearCount: 0,
  averageMarks: null,
};

function subject(partial: Partial<MockSubject> & Pick<MockSubject, "id" | "slug" | "name">): MockSubject {
  return {
    resumeAttemptId: null,
    resumeQuestionType: null,
    pools: empty,
    theoryPools: empty,
    ...partial,
  };
}

test("empty-pool subjects stay selectable and report zero counts", () => {
  const social = subject({
    id: "social",
    slug: "social-studies",
    name: "Social Studies",
    pools: empty,
    theoryPools: {
      mixed: 12,
      easy: 4,
      standard: 4,
      challenging: 4,
      sourceYearCount: 2,
      averageMarks: 8,
    },
  });
  const objectivePools = mockPoolsForSubject(social, "objective");
  assert.equal(objectivePools.mixed, 0);
  assert.deepEqual(mockCountChoices(objectivePools.mixed, 100), []);
  const theoryPools = mockPoolsForSubject(social, "theory");
  assert.equal(theoryPools.mixed, 12);
  assert.ok(mockCountChoices(theoryPools.mixed, 100).includes(10));
});

test("subject search fold matches case-insensitively", () => {
  const fold = (text: string) =>
    text
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase();
  const names = ["English Language", "Social Studies", "Mathematics"];
  const q = fold("soc");
  assert.deepEqual(
    names.filter((name) => fold(name).includes(q)),
    ["Social Studies"],
  );
});
