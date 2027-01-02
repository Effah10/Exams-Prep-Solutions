import assert from "node:assert/strict";
import { test } from "node:test";

import { allocationDraft, parseAllocationOverview, parseAllocationPaper } from "./theory-allocations.ts";
import { isOversightFlag, parseSubmissionFilters, parseSubmissionQueue, parseSubmissionState, submissionQuery, submissionReason } from "./theory-submissions.ts";

const ID = "47000000-0000-4000-8000-000000000010";

test("filters accept only known values and old setup links open the marks tab", () => {
  const filters = parseSubmissionFilters({ subject: ID, paper: "not-a-uuid", status: "failed", page: "3" });
  assert.deepEqual(filters, { tab: "submissions", subject: ID, paper: "", status: "failed", page: 3 });
  assert.equal(submissionQuery(filters, 3), `?subject=${ID}&status=failed&page=3`);
  assert.equal(parseSubmissionFilters({ status: "awaiting", tab: "setup" }).status, "");
  assert.equal(parseSubmissionFilters({ tab: "setup" }).tab, "marks");
  assert.equal(submissionQuery({ tab: "marks", paper: ID }), `?tab=marks&paper=${ID}`);
});

test("an unknown status is shown for attention, never as marked", () => {
  assert.equal(parseSubmissionState({ status: "weird" }).status, "needs_attention");
  assert.equal(parseSubmissionState({}).canRelease, false);
  const queue = parseSubmissionQueue({ total: "41", counts: { processing: "2", needsAttention: 1 }, items: [{ attemptId: ID, kind: "mixed", state: { status: "marked" }, awardedTotal: "0.00", maximumTotal: "40.00" }] }, 1);
  assert.equal(queue?.pageCount, 3);
  assert.equal(queue?.counts.needs_attention, 1);
  assert.equal(queue?.items[0].awarded, 0);
  assert.equal(queue?.items[0].fullExam, true);
  assert.equal(parseSubmissionQueue(null, 1), null);
});

test("every stored reason has a plain explanation", () => {
  assert.equal(submissionReason(null), null);
  assert.equal(submissionReason("allocation_mismatch"), "older");
  assert.equal(submissionReason("provider_insufficient_balance"), "account");
  assert.equal(submissionReason("provider_rate_limited"), "busy");
  assert.equal(submissionReason("something_new"), "other");
  assert.ok(isOversightFlag("low_confidence") && !isOversightFlag("made_up"));
});

test("allocations show the suggestion first, then what is in use, then the estimate", () => {
  const record = (maximum: number) => ({ source: "staff", maximum: String(maximum), targets: [{ key: "", maximum }] });
  const paper = parseAllocationPaper({
    paperId: ID, subject: "English", questions: [
      { questionId: "q1", revision: "r1", state: "approved", active: record(30), proposed: record(25), estimate: record(20) },
      { questionId: "q2", revision: "r2", state: "odd", estimate: record(20) },
      { questionId: "q3" },
    ],
  });
  assert.deepEqual(paper?.questions.map((question) => allocationDraft(question)?.maximum), [25, 20]);
  assert.equal(paper?.questions[1].state, "missing");
  assert.equal(parseAllocationOverview([{ paperId: ID, needsMarks: "3" }, {}])[0].needsMarks, 3);
  assert.equal(parseAllocationPaper(null), null);
});
