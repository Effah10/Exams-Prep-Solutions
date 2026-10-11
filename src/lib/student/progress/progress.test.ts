import assert from "node:assert/strict";
import test from "node:test";

import { parseProgressMode, parseProgressPage, progressHref, progressModeLabelKey, progressPracticeHref, progressQueryAfter, progressResultsHref, progressSearch } from "./links.ts";
import { parseProgressHistory, parseProgressSummary } from "./parse.ts";

test("progress links keep filters and use the existing results routes", () => {
  assert.equal(progressHref({}), "/student/progress");
  assert.equal(progressHref({ mode: "mock_instant", subject: "mathematics", page: 2 }), "/student/progress?mode=mock_instant&subject=mathematics&page=2");
  assert.equal(progressHref({ mode: "all", page: 1 }), "/student/progress");
  assert.equal(progressSearch({ mode: "learn", subject: "mathematics", page: 1 }), "mode=learn&subject=mathematics");
  assert.deepEqual(progressQueryAfter({ mode: "mock_end", subject: "mathematics", page: 3 }, { mode: "learn" }, "filter"), { mode: "learn", subject: "mathematics", page: 1 });
  assert.deepEqual(progressQueryAfter({ mode: "learn", subject: "", page: 1 }, { page: 2 }, "page"), { mode: "learn", subject: "", page: 2 });
  assert.equal(progressModeLabelKey("mock", "instant"), "modeMockInstant");
  assert.equal(progressModeLabelKey("mock", "end"), "modeMockEnd");
  assert.equal(progressModeLabelKey("past_paper", null), "modePast");
  assert.equal(parseProgressMode("mock_end"), "mock_end");
  assert.equal(parseProgressMode("nope"), "all");
  assert.equal(parseProgressPage("3"), 3);
  assert.equal(parseProgressPage("0"), 1);
  assert.equal(progressResultsHref("learn", "attempt-1"), "/student/practice/attempt-1/results");
  assert.equal(progressResultsHref("past_paper", "attempt-2"), "/student/past-papers/attempt-2/results");
  assert.equal(progressResultsHref("mock", "attempt-3"), "/student/mock/attempt-3/results");
  assert.equal(progressPracticeHref("mathematics", "topic-1"), "/student/subjects/mathematics/practice?topic=topic-1");
});

test("progress parsing keeps modes, unanswered counts and topic buckets apart", () => {
  const summary = parseProgressSummary({
    minimumEvidence: 5,
    weakAccuracyBelow: 60,
    completed: { learn: 1, pastPaper: 1, mockInstant: 0, mockEnd: 1 },
    scoredAnswers: 6,
    correctAnswers: 3,
    unanswered: 2,
    accuracy: 50,
    assessment: { scored: 4, correct: 1, accuracy: 25 },
    subjects: [{ id: "s", name: "Mathematics", slug: "mathematics", scored: 6, correct: 3, unanswered: 2, accuracy: 50, assessmentScored: 4, assessmentCorrect: 1, assessmentAccuracy: 25 }],
    weakTopics: [{ subjectId: "s", subjectSlug: "mathematics", topicId: "algebra", topicName: "Algebra", scored: 6, correct: 3, accuracy: 50, practiseAvailable: true }],
    limitedTopics: [{ subjectId: "s", subjectSlug: "mathematics", topicId: "geometry", topicName: "Geometry", scored: 2, correct: 0, accuracy: 0 }],
  });
  assert.ok(summary);
  assert.equal(summary?.completed.mockInstant, 0);
  assert.equal(summary?.completed.mockEnd, 1);
  assert.equal(summary?.unanswered, 2);
  assert.equal(summary?.subjects[0]?.scored, 6);
  assert.equal(summary?.assessment.scored, 4);
  assert.equal(summary?.assessment.accuracy, 25);
  assert.equal(summary?.subjects[0]?.assessmentScored, 4);
  assert.equal(summary?.subjects[0]?.assessmentAccuracy, 25);
  assert.equal(summary?.weakTopics[0]?.practiseAvailable, true);
  assert.equal(summary?.limitedTopics[0]?.topicName, "Geometry");
  assert.equal(summary?.weakTopics.some((topic) => topic.topicId === "geometry"), false);

  const history = parseProgressHistory({
    total: 1,
    limit: 10,
    offset: 0,
    items: [{
      id: "attempt-3",
      subjectId: "s",
      subjectName: "Mathematics",
      subjectSlug: "mathematics",
      learningMode: "mock",
      feedbackMode: "instant",
      submittedAt: "2026-10-01T00:00:00Z",
      percentage: 40,
      questionText: "must not surface",
      correctOptionId: "secret",
    }],
  });
  assert.equal(history?.items[0]?.href, "/student/mock/attempt-3/results");
  assert.equal(history?.items[0]?.feedbackMode, "instant");
  assert.equal(JSON.stringify(history).includes("correctOptionId"), false);
  assert.equal(JSON.stringify(history).includes("questionText"), false);
});
