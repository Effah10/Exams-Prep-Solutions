import assert from "node:assert/strict";
import test from "node:test";

import { parseProgressMode, parseProgressPage, parseProgressView, progressHref, progressModeLabelKey, progressPracticeHref, progressQueryAfter, progressResultsHref, progressSearch } from "./links.ts";
import { parseProgressHistory, parseProgressSummary } from "./parse.ts";

test("progress links keep filters and use the existing results routes", () => {
  assert.equal(progressHref({}), "/student/progress");
  assert.equal(progressHref({ mode: "mock_instant", subject: "mathematics", page: 2 }), "/student/progress?mode=mock_instant&subject=mathematics&page=2");
  assert.equal(progressHref({ mode: "all", page: 1 }), "/student/progress");
  assert.equal(progressHref({ view: "hidden" }), "/student/progress?history=hidden");
  assert.equal(progressHref({ view: "unread", mode: "mock_end" }), "/student/progress?mode=mock_end&history=unread");
  assert.deepEqual(["unread", "hidden", "other", undefined].map(parseProgressView), ["unread", "hidden", "all", "all"]);
  assert.equal(progressSearch({ mode: "learn", subject: "mathematics", page: 1 }), "mode=learn&subject=mathematics");
  assert.deepEqual(progressQueryAfter({ mode: "mock_end", subject: "mathematics", page: 3, view: "all" }, { mode: "learn" }, "filter"), { mode: "learn", subject: "mathematics", page: 1, view: "all" });
  assert.deepEqual(progressQueryAfter({ mode: "learn", subject: "", page: 1, view: "hidden" }, { page: 2 }, "page"), { mode: "learn", subject: "", page: 2, view: "hidden" });
  assert.deepEqual(progressQueryAfter({ mode: "learn", subject: "", page: 4, view: "all" }, { view: "hidden" }, "filter"), { mode: "learn", subject: "", page: 1, view: "hidden" });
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

test("progress parsing keeps finalised theory marks apart and shows unmarked theory as awaiting", () => {
  const summary = parseProgressSummary({
    completed: { learn: 0, pastPaper: 1, mockInstant: 0, mockEnd: 0, theoryAssessed: 1 },
    assessment: { scored: 4, correct: 2, accuracy: 50 },
    theory: { assessed: 1, awaiting: 2, awarded: "42.5", maximum: 60, percentage: 70.8 },
    subjects: [{ id: "s", name: "Social Studies", slug: "social", theoryAssessed: 1, theoryAwaiting: 2, theoryAwarded: 42.5, theoryMaximum: 60, theoryPercentage: 70.8 }],
  });
  assert.equal(summary?.completed.pastPaper, 1);
  assert.equal(summary?.completed.theoryAssessed, 1);
  assert.deepEqual(summary?.theory, { assessed: 1, awaiting: 2, awarded: 42.5, maximum: 60, percentage: 70.8 });
  assert.equal(summary?.assessment.accuracy, 50);
  assert.equal(summary?.subjects[0]?.theoryAwarded, 42.5);
  assert.equal(summary?.subjects[0]?.assessmentAccuracy, null);

  const legacy = parseProgressSummary({ completed: { learn: 1, pastPaper: 0, mockInstant: 0, mockEnd: 0 } });
  assert.deepEqual(legacy?.theory, { assessed: 0, awaiting: 0, awarded: 0, maximum: 0, percentage: null });

  const history = parseProgressHistory({
    total: 3,
    items: [
      { id: "t1", learningMode: "past_paper", questionType: "theory", assessmentStatus: "awaiting", percentage: null },
      { id: "t2", learningMode: "past_paper", questionType: "theory", assessmentStatus: "marked", percentage: 70 },
      { id: "o1", learningMode: "past_paper", questionType: "objective", assessmentStatus: null, percentage: 80 },
    ],
  });
  assert.deepEqual(history?.items.map((item) => [item.theory, item.awaitingAssessment, item.percentage]), [
    [true, true, null],
    [true, false, 70],
    [false, false, 80],
  ]);
});
