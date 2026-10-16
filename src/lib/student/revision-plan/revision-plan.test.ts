import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseRevisionPlan, parseRevisionStartResult, revisionRecommendedCount } from "./parse.ts";

const activity = {
  id: "a1111111-1111-4111-8111-111111111111",
  kind: "weak_topic",
  status: "ready",
  position: 1,
  subjectId: "s1111111-1111-4111-8111-111111111111",
  subjectSlug: "mathematics",
  subjectName: "Mathematics",
  topicId: "t1111111-1111-4111-8111-111111111111",
  topicName: "Algebra",
  evidenceScored: 10,
  evidenceCorrect: 4,
  evidenceAccuracy: 40,
  recommendedCount: 10,
  availableCount: 12,
  attemptId: null,
  completedAt: null,
};

describe("revision plan parse", () => {
  it("accepts a plan payload without answer keys", () => {
    const plan = parseRevisionPlan({
      planId: "p1111111-1111-4111-8111-111111111111",
      createdAt: "2026-10-16T10:00:00.000Z",
      updatedAt: "2026-10-16T10:00:00.000Z",
      minimumEvidence: 5,
      weakAccuracyBelow: 60,
      entitled: true,
      activities: [activity],
      completed: [],
    });
    assert.equal(plan?.activities[0]?.topicName, "Algebra");
    assert.equal(plan?.activities[0]?.evidenceCorrect, 4);
    assert.equal(JSON.stringify(plan).includes("correctOption"), false);
  });

  it("rejects malformed activities and start results", () => {
    assert.equal(parseRevisionPlan({ planId: "x" }), null);
    assert.equal(parseRevisionStartResult({ status: "ok", action: "started" }), null);
  });

  it("parses a start result", () => {
    const started = parseRevisionStartResult({
      status: "ok",
      action: "resume",
      attemptId: "e1111111-1111-4111-8111-111111111111",
      plan: {
        planId: "p1111111-1111-4111-8111-111111111111",
        createdAt: "2026-10-16T10:00:00.000Z",
        updatedAt: "2026-10-16T10:00:00.000Z",
        minimumEvidence: 5,
        weakAccuracyBelow: 60,
        entitled: false,
        activities: [{ ...activity, status: "in_progress", attemptId: "e1111111-1111-4111-8111-111111111111" }],
        completed: [],
      },
    });
    assert.equal(started?.status, "ok");
    if (started?.status === "ok") {
      assert.equal(started.action, "resume");
      assert.equal(started.plan.entitled, false);
    }
  });

  it("parses a durable unavailable start result", () => {
    const unavailable = parseRevisionStartResult({
      status: "unavailable",
      code: "content_unavailable",
      plan: {
        planId: "p1111111-1111-4111-8111-111111111111",
        createdAt: "2026-10-16T10:00:00.000Z",
        updatedAt: "2026-10-16T10:00:00.000Z",
        minimumEvidence: 5,
        weakAccuracyBelow: 60,
        entitled: true,
        activities: [{ ...activity, status: "unavailable" }],
        completed: [],
      },
    });
    assert.equal(unavailable?.status, "unavailable");
    if (unavailable?.status === "unavailable") {
      assert.equal(unavailable.code, "content_unavailable");
      assert.equal(unavailable.plan.activities[0]?.status, "unavailable");
    }
  });
});

describe("revisionRecommendedCount", () => {
  it("picks the largest supported Learn count", () => {
    assert.equal(revisionRecommendedCount(0), 0);
    assert.equal(revisionRecommendedCount(3), 3);
    assert.equal(revisionRecommendedCount(7), 5);
    assert.equal(revisionRecommendedCount(12), 10);
    assert.equal(revisionRecommendedCount(20), 20);
  });
});
