import assert from "node:assert/strict";
import test from "node:test";

import {
  buildPublicationBlockers,
  groupProblemsByReason,
  publicationHasBlockingIssues,
  sanitizePublishRpcMessage,
} from "./exam-paper-publish-blockers.ts";

const PAPER = "5cddd1fd-dc9e-4140-9672-11371b0c44e3";
const Q1 = "eed56730-1111-4111-8111-111111111111";
const Q2 = "fd0ef8fd-2222-4222-8222-222222222222";
const Q3 = "b56ed745-3333-4333-8333-333333333333";

test("sanitizePublishRpcMessage strips readiness JSON payloads", () => {
  assert.equal(sanitizePublishRpcMessage('PAPER_NOT_READY:{"ready":false,"issues":["ineligible_questions"]}'), undefined);
  assert.equal(sanitizePublishRpcMessage("PAPER_NOT_READY: not_publishable"), undefined);
  assert.equal(sanitizePublishRpcMessage("PAPER_NOT_READY: Display order has gaps"), "Display order has gaps");
});

test("publicationHasBlockingIssues ignores confirm_questions alone", () => {
  assert.equal(
    publicationHasBlockingIssues({
      missingDetails: [],
      paperIssues: ["confirm_questions"],
      problems: [],
      publishable: true,
    }),
    false,
  );
  assert.equal(
    publicationHasBlockingIssues({
      missingDetails: [],
      paperIssues: ["confirm_questions"],
      problems: [{ questionId: Q1, displayOrder: 1, sourceNumber: 1, reasons: ["correct_option"] }],
      publishable: false,
    }),
    true,
  );
});

test("buildPublicationBlockers groups question reasons and routes Fix links", () => {
  const built = buildPublicationBlockers({
    paperId: PAPER,
    publication: {
      memberCount: 46,
      missingDetails: [],
      paperIssues: ["confirm_questions"],
      problems: [
        { questionId: Q1, displayOrder: 2, sourceNumber: 2, reasons: ["correct_option"] },
        { questionId: Q2, displayOrder: 5, sourceNumber: 5, reasons: ["correct_option"] },
        { questionId: Q3, displayOrder: 42, sourceNumber: 1, reasons: ["ambiguous_prompt_structure"] },
      ],
    },
    memberMetaById: new Map([
      [Q1, { questionType: "objective" }],
      [Q2, { questionType: "objective" }],
      [Q3, { questionType: "theory" }],
    ]),
  });

  assert.equal(built.summary, "3 of 46 questions need attention");
  assert.equal(built.blockers.length, 3);
  assert.equal(
    groupProblemsByReason([
      { questionId: Q1, displayOrder: 2, sourceNumber: 2, reasons: ["correct_option"] },
      { questionId: Q2, displayOrder: 5, sourceNumber: 5, reasons: ["correct_option"] },
      { questionId: Q3, displayOrder: 42, sourceNumber: 1, reasons: ["ambiguous_prompt_structure"] },
    ]).size,
    2,
  );
  assert.match(built.blockers[0]!.href ?? "", /memberFilter=attention#question-/);
  assert.match(built.blockers[2]!.href ?? "", /#paper-answers-review/);
  assert.doesNotMatch(built.blockers.map((b) => b.reason).join(" "), /\{/);
});

test("missing paper details route to Edit details only", () => {
  const built = buildPublicationBlockers({
    paperId: PAPER,
    publication: {
      memberCount: 0,
      missingDetails: ["duration_minutes"],
      paperIssues: ["no_questions"],
      problems: [],
    },
  });
  assert.equal(built.blockers[0]!.kind, "detail");
  assert.match(built.blockers[0]!.href ?? "", /tab=details&edit=1/);
  assert.equal(built.blockers[1]!.kind, "paper");
  assert.match(built.blockers[1]!.href ?? "", /tab=questions/);
});
