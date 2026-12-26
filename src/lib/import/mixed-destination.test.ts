import assert from "node:assert/strict";
import test from "node:test";

import {
  importDestinationMode,
  importPrimaryPaperId,
  importSharesMixedPaper,
  missingMembershipsByDestination,
  mixedImportCapacityViolation,
  mixedSourceNumberSupported,
} from "./mixed-destination.ts";

test("mixed imports default to one Mixed destination", () => {
  assert.equal(
    importDestinationMode({
      documentKind: "mixed",
      sections: [
        { kind: "objective", examPaperId: null },
        { kind: "theory", examPaperId: null },
      ],
    }),
    "mixed",
  );
});

test("explicit split preference is kept when nothing is linked yet", () => {
  assert.equal(
    importDestinationMode({
      documentKind: "mixed",
      preference: "split",
      sections: [
        { kind: "objective", examPaperId: null },
        { kind: "theory", examPaperId: null },
      ],
    }),
    "split",
  );
});

test("two different linked papers stay split and are never collapsed", () => {
  assert.equal(
    importDestinationMode({
      documentKind: "mixed",
      preference: "mixed",
      sections: [
        { kind: "objective", examPaperId: "obj", paperType: "objective" },
        { kind: "theory", examPaperId: "thy", paperType: "theory" },
      ],
    }),
    "split",
  );
  assert.equal(
    importSharesMixedPaper([
      { kind: "objective", examPaperId: "obj" },
      { kind: "theory", examPaperId: "thy" },
    ]),
    false,
  );
});

test("shared Mixed paper id is treated as one destination", () => {
  assert.equal(
    importDestinationMode({
      documentKind: "mixed",
      sections: [
        { kind: "objective", examPaperId: "mix", paperType: "mixed" },
        { kind: "theory", examPaperId: "mix", paperType: "mixed" },
      ],
    }),
    "mixed",
  );
  assert.equal(
    importSharesMixedPaper([
      { kind: "objective", examPaperId: "mix" },
      { kind: "theory", examPaperId: "mix" },
    ]),
    true,
  );
});

test("missing memberships use each section destination; shared Mixed counts once", () => {
  const membersByPaper = new Map([
    ["obj", new Set(["q1", "q2"])],
    ["thy", new Set(["q3"])],
    ["mix", new Set(["q1", "q2", "q3"])],
  ]);

  const split = missingMembershipsByDestination({
    sections: [
      { id: "s-obj", kind: "objective", examPaperId: "obj", questionCount: 2 },
      { id: "s-thy", kind: "theory", examPaperId: "thy", questionCount: 1 },
    ],
    items: [
      { sectionId: "s-obj", reviewState: "saved", savedQuestionId: "q1" },
      { sectionId: "s-obj", reviewState: "saved", savedQuestionId: "q2" },
      { sectionId: "s-thy", reviewState: "saved", savedQuestionId: "q3" },
    ],
    membersByPaper,
  });
  assert.equal(split.overallMissing, 0);
  assert.equal(split.bySection[0].missing, 0);
  assert.equal(split.bySection[1].missing, 0);

  const mixedMissingTheory = missingMembershipsByDestination({
    sections: [
      { id: "s-obj", kind: "objective", examPaperId: "mix", questionCount: 2 },
      { id: "s-thy", kind: "theory", examPaperId: "mix", questionCount: 2 },
    ],
    items: [
      { sectionId: "s-obj", reviewState: "saved", savedQuestionId: "q1" },
      { sectionId: "s-obj", reviewState: "saved", savedQuestionId: "q2" },
      { sectionId: "s-thy", reviewState: "saved", savedQuestionId: "q3" },
      { sectionId: "s-thy", reviewState: "saved", savedQuestionId: "q4" },
    ],
    membersByPaper,
  });
  assert.equal(mixedMissingTheory.overallSaved, 4);
  assert.equal(mixedMissingTheory.overallOnPaper, 3);
  assert.equal(mixedMissingTheory.overallMissing, 1);
});

test("primary paper prefers the shared Mixed destination over a stale Objective batch link", () => {
  assert.equal(
    importPrimaryPaperId({
      examPaperId: "old-objective",
      sections: [
        { kind: "objective", examPaperId: "mix", paperType: "mixed" },
        { kind: "theory", examPaperId: "mix", paperType: "mixed" },
      ],
    }),
    "mix",
  );
  assert.equal(
    importPrimaryPaperId({
      examPaperId: "obj",
      sections: [
        { kind: "objective", examPaperId: "obj", paperType: "objective" },
        { kind: "theory", examPaperId: "thy", paperType: "theory" },
      ],
    }),
    "obj",
  );
  assert.equal(
    importPrimaryPaperId({
      examPaperId: null,
      sections: [{ kind: "theory", examPaperId: "thy", paperType: "theory" }],
    }),
    "thy",
  );
});

test("Mixed capacity rejects objective source numbers above 249 and theory above 250", () => {
  assert.equal(mixedSourceNumberSupported("objective", 249), true);
  assert.equal(mixedSourceNumberSupported("objective", 250), false);
  assert.equal(mixedSourceNumberSupported("theory", 250), true);
  assert.equal(mixedSourceNumberSupported("theory", 251), false);
  assert.deepEqual(
    mixedImportCapacityViolation([
      { itemKind: "objective", sourceNumber: 60 },
      { itemKind: "theory", sourceNumber: 251 },
    ]),
    { kind: "theory", sourceNumber: 251 },
  );
});
