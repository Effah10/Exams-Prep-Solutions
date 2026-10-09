import type { PracticeQuestionItem, PracticeReviewItem, PracticeSetupSnapshot } from "../practice/types.ts";

export type StudentPaper = {
  id: string; title: string | null; year: number | null; paperType: string;
  paperNumber: string | null; durationMinutes: number | null; instructions: string | null;
  questionCount: number; startable: boolean; reason: string | null;
};

export type StudentExamPaper = StudentPaper & {
  subjectId:string; subjectName:string; subjectSlug:string; resumeAttemptId:string|null;
};

export type PastPaperSession = {
  attemptId: string; subjectId: string; learningMode: "past_paper"; status: "in_progress" | "submitted" | "auto_submitted" | "abandoned";
  mode: "practice"; practiceSetup: PracticeSetupSnapshot | null;
  startedAt: string; expiresAt: string | null; serverNow: string | null; submittedAt: string | null;
  paper: { paperId: string; title: string | null; year: number; paperType: string; durationMinutes: number; instructions: string | null; questionCount: number };
  objectiveScore: number | null; maximumScore: number | null; percentage: number | null;
  questions: Array<PracticeQuestionItem & { flagged: boolean }>;
  review?: PracticeReviewItem[]; counts?: { correct: number; incorrect: number; unanswered: number };
};

export function pastPaperCounts(questions: PastPaperSession["questions"]) {
  return questions.reduce((counts, item) => ({
    answered: counts.answered + (item.selection ? 1 : 0),
    unanswered: counts.unanswered + (item.selection ? 0 : 1),
    flagged: counts.flagged + (item.flagged ? 1 : 0),
  }), { answered: 0, unanswered: 0, flagged: 0 });
}
