"use server";

import type { ExamPaperDeleteState, ExamPaperFormState, ExamPaperMembershipState, ExamPaperStatusState } from "@/lib/content/exam-paper-rules";

export async function fixtureSavePaper(previous: ExamPaperFormState): Promise<ExamPaperFormState> {
  return { ...previous, attempt: (previous.attempt ?? 0) + 1 };
}

export async function fixturePaperStatus(previous: ExamPaperStatusState): Promise<ExamPaperStatusState> {
  return { ...previous, attempt: (previous.attempt ?? 0) + 1 };
}

export async function fixtureSavePaperQuestion(previous: ExamPaperMembershipState): Promise<ExamPaperMembershipState> {
  return { ...previous, attempt: (previous.attempt ?? 0) + 1 };
}

export async function fixtureRemovePaperQuestion(previous: ExamPaperMembershipState): Promise<ExamPaperMembershipState> {
  return { ...previous, attempt: (previous.attempt ?? 0) + 1 };
}

export async function fixtureAddPaperQuestions(previous: ExamPaperMembershipState): Promise<ExamPaperMembershipState> {
  return { ...previous, attempt: (previous.attempt ?? 0) + 1 };
}

export async function fixtureMovePaperQuestion(previous: ExamPaperMembershipState): Promise<ExamPaperMembershipState> {
  return { ...previous, attempt: (previous.attempt ?? 0) + 1 };
}

export async function fixtureSetPaperMarks(previous: ExamPaperMembershipState): Promise<ExamPaperMembershipState> {
  return { ...previous, attempt: (previous.attempt ?? 0) + 1 };
}

export async function fixtureDeletePaper(previous: ExamPaperDeleteState): Promise<ExamPaperDeleteState> {
  return { ...previous, attempt: (previous.attempt ?? 0) + 1 };
}
