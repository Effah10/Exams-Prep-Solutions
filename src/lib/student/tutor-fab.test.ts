import assert from "node:assert/strict";
import test from "node:test";

import {
  clampTutorFabPosition,
  shouldShowAskTutorFab,
  tutorConversationHref,
} from "./tutor-fab.ts";

test("FAB is hidden on the AI Tutor page and during active exams or mocks", () => {
  assert.equal(shouldShowAskTutorFab("/student/dashboard", true), true);
  assert.equal(shouldShowAskTutorFab("/student/ai-tutor", true), false);
  assert.equal(shouldShowAskTutorFab("/student/ai-tutor?c=abc", true), false);
  assert.equal(shouldShowAskTutorFab("/student/mock/attempt-1", true), false);
  assert.equal(shouldShowAskTutorFab("/student/past-papers/attempt-1", true), false);
  assert.equal(shouldShowAskTutorFab("/student/practice/attempt-1", true), false);
  assert.equal(shouldShowAskTutorFab("/student/exams", true), true);
  assert.equal(shouldShowAskTutorFab("/student/mock", true), true);
  assert.equal(shouldShowAskTutorFab("/student/dashboard", false), false);
});

test("FAB position stays inside the viewport", () => {
  const clamped = clampTutorFabPosition(
    { left: -40, top: 9000 },
    { width: 56, height: 56 },
    { width: 390, height: 800 },
  );
  assert.equal(clamped.left, 12);
  assert.equal(clamped.top, 800 - 56 - 12);
});

test("conversation handoff URL carries only the conversation id", () => {
  const href = tutorConversationHref("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  assert.equal(href, "/student/ai-tutor?c=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  assert.doesNotMatch(href, /q=/);
});
