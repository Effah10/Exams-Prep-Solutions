"use server";

import { allowDevFixtures } from "@/app/dev/_fixtures/admin";
import {
  assertNoAnswerKeysInSession,
  checkFixtureAnswer,
  createFixturePracticeSession,
  fixtureAnswerKeys,
  submitFixturePractice,
} from "@/lib/student/practice/fixtures";
import type { PracticeFeedback, PracticeSessionPayload } from "@/lib/student/practice/types";

/** Development fixtures only: the answer bank stays on the server, exactly like the live RPCs. */
function guard() {
  if (!allowDevFixtures()) throw new Error("Fixtures are disabled");
}

export async function startFixturePracticeAction(input: {
  requestedCount: number;
  topicId: string | null;
  clientRequestId: string;
}): Promise<PracticeSessionPayload> {
  guard();
  const session = createFixturePracticeSession(input);
  assertNoAnswerKeysInSession(session);
  return session;
}

export async function checkFixtureAnswerAction(input: {
  questionId: string;
  optionId: string;
  failFirst?: boolean;
}): Promise<{ status: "ok"; feedback: PracticeFeedback } | { status: "error"; code: string }> {
  guard();
  if (input.failFirst) return { status: "error", code: "check_failed" };
  const feedback = checkFixtureAnswer(input.questionId, input.optionId);
  return feedback ? { status: "ok", feedback } : { status: "error", code: "invalid_option" };
}

/** `savedAnswers`: mark saved but unchecked choices too, as the pre-019 submit does. */
export async function submitFixturePracticeAction(session: PracticeSessionPayload, savedAnswers = false): Promise<PracticeSessionPayload> {
  guard();
  const marked = savedAnswers
    ? session
    : { ...session, questions: session.questions.map((item) => (item.feedback ? item : { ...item, selection: null })) };
  return submitFixturePractice(marked, fixtureAnswerKeys(marked));
}
