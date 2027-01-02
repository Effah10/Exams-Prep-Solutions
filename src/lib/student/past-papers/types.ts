import type { PracticeQuestionItem, PracticeReviewItem, PracticeSetupSnapshot } from "../practice/types.ts";
import type { PaperSourceClassification } from "../../content/paper-source.ts";
import type { AttemptLayout } from "../attempt-layout.ts";

export { isPracticeMaterial, parsePaperSourceClassification, type PaperSourceClassification } from "../../content/paper-source.ts";

export type StudentPaper = {
  id: string; title: string | null; year: number | null; paperType: string;
  paperNumber: string | null; durationMinutes: number | null; instructions: string | null;
  questionCount: number;
  /** How many answers the paper requires (from selection rule). */
  answerCount: number | null;
  /** Structure maximum marks when the paper config supports a single total. */
  totalMarks: number | null;
  startable: boolean; reason: string | null;
};

export type StudentExamPaper = StudentPaper & {
  subjectId: string;
  subjectName: string;
  subjectSlug: string;
  resumeAttemptId: string | null;
  examBody?: string | null;
  examination?: string | null;
  session?: string | null;
  countryCode?: string | null;
  /** Provenance; practice adaptations and independent practice sets are never official papers. */
  sourceClassification?: PaperSourceClassification | null;
  /** School or private candidates; papers for different categories never form one Full exam. */
  candidateCategory?: "school" | "private" | null;
  /** Version or variant label; papers from different versions never form one Full exam. */
  examVersion?: string | null;
  /** Published as one component (e.g. Paper 1 Part A) rather than the complete examination. */
  componentOnly?: boolean;
  /** Listed in a staff Full exam pairing; such papers are never auto-paired. */
  staffPaired?: boolean;
  /** Published question split; mixed papers carry both. */
  objectiveCount?: number | null;
  theoryCount?: number | null;
  sectionADurationMinutes?: number | null;
  sectionBDurationMinutes?: number | null;
  /** Confirmed section rules from the published structure. */
  selectionSections?: { label: string; title: string | null; mode: "all" | "choose"; pick: number | null; from: number; to: number }[];
  /**
   * Publication time used for Recently published sorting.
   * Fallback for legacy records without first_published_at is created_at, never updated_at.
   */
  publishedAt?: string | null;
};

export type StaffFullExamPairRow = {
  id: string;
  objectivePaperId: string;
  theoryPaperId: string;
};

export type PastPaperQuestionItem = PracticeQuestionItem & {
  flagged: boolean;
  /** Present on mixed past papers for theory questions. */
  itemType?: "objective" | "theory";
  theoryNodes?: TheoryAnswerNode[];
  theoryMarks?: number | null;
  responses?: TheoryResponseMap;
};

/** Separately timed Section A/B state from attempt_section_payload. Absent on legacy attempts. */
export type PastPaperSectionState = {
  mode: "sectioned";
  activeSection: "A" | "break" | "B" | "done";
  sectionAExpiresAt: string | null;
  sectionBExpiresAt: string | null;
  sectionAClosedAt: string | null;
  sectionBClosedAt: string | null;
  sectionADurationMinutes: number | null;
  sectionBDurationMinutes: number | null;
  followOnPaperId: string | null;
  pairedFromAttemptId: string | null;
};

export type PastPaperTheoryReviewItem = {
  attemptQuestionId: string;
  displayOrder: number;
  question: Record<string, unknown>;
  responses: TheoryResponseMap;
  contentChanged?: boolean;
  itemType: "theory";
  markingStatus: "awaiting" | "marked";
};

export type PastPaperSession = {
  attemptId: string; subjectId: string; learningMode: "past_paper"; delivery: "objective"; status: "in_progress" | "submitted" | "auto_submitted" | "abandoned";
  mode: "practice"; practiceSetup: PracticeSetupSnapshot | null;
  startedAt: string; expiresAt: string | null; serverNow: string | null; submittedAt: string | null;
  paper: { paperId: string; title: string | null; year: number; paperType: string; durationMinutes: number; instructions: string | null; questionCount: number };
  objectiveScore: number | null; maximumScore: number | null; percentage: number | null;
  questions: PastPaperQuestionItem[];
  review?: PracticeReviewItem[]; counts?: { correct: number; incorrect: number; unanswered: number };
  theoryReview?: PastPaperTheoryReviewItem[];
  theoryAssessment?: TheoryAssessmentResult | null;
  /** Present when the attempt uses separately timed sections. */
  section?: PastPaperSectionState | null;
  assetUrls?: Record<string, string>;
  /** Frozen examination structure and shared passages, when the paper has them. */
  layout?: AttemptLayout | null;
};

export type TheoryAnswerNode = {
  key: string;
  parentKey: string | null;
  label: string | null;
  prompt: string;
  marks: number | null;
  answerable: boolean;
  depth: number;
  displayOrder: number;
};

export type TheoryResponseMap = Record<string, { text: string; revision: number }>;

/** Present only after a marker finalises the assessment. Missing marks stay null. */
export type TheoryQuestionResult = {
  awarded: number | null;
  maximum: number | null;
  marks: Record<string, number>;
  comment: string | null;
};

export type TheoryScoreComponent = {
  key: string;
  label: string;
  weightPercent: number;
  earned: number;
  attainable: number;
  contribution: number;
};

export type TheoryAssessmentResult =
  | { status: "awaiting" }
  | {
      status: "marked";
      awarded: number;
      maximum: number;
      percentage: number;
      assessedAt: string | null;
      /** Always practice — never an official WASSCE grade. */
      resultLabel: "practicePaperPercentage";
      weightingMode: "unweighted" | "components";
      components: TheoryScoreComponent[];
      /** Raw mark sum; must not replace weighted percentage when components are set. */
      rawEarned: number | null;
      rawAttainable: number | null;
      rawPercentage: number | null;
    };

export type TheoryPastPaperQuestion = {
  attemptQuestionId: string;
  displayOrder: number;
  flagged: boolean;
  included?: boolean;
  required?: boolean;
  responses: TheoryResponseMap;
  result?: TheoryQuestionResult | null;
  question: {
    questionId: string;
    version: number;
    questionType: "theory";
    questionText: string;
    sourceNumber: number | null;
    marks: number | null;
    nodes: TheoryAnswerNode[];
  };
};

export type TheoryChoiceGroup = { label: string; pick: number; questionIds: string[] };

export type TheoryPastPaperSession = {
  attemptId: string;
  subjectId: string;
  learningMode: "past_paper" | "mock";
  delivery: "theory";
  status: PastPaperSession["status"];
  mode: "practice" | "mock";
  startedAt: string;
  expiresAt: string | null;
  serverNow: string | null;
  submittedAt: string | null;
  paper: PastPaperSession["paper"] & {
    paperType: "theory";
    questionSelectionRule: string | null;
    questionSelectionConfig: {
      count?: number | null;
      requiredQuestionIds?: string[];
      additionalCount?: number | null;
      questionCount?: number | null;
      /** Separate choices, such as "one from Section B and three from Section C". */
      groups?: TheoryChoiceGroup[];
    } | null;
    expectedQuestionCount: number | null;
  };
  objectiveScore: null;
  maximumScore: null;
  percentage: null;
  questions: TheoryPastPaperQuestion[];
  counts: { answered: number; unanswered: number };
  assessment?: TheoryAssessmentResult | null;
  section?: PastPaperSectionState | null;
  /** Signed URLs for `eps-asset:…` figures in this session (server-built; not refetched client-side). */
  assetUrls?: Record<string, string>;
  layout?: AttemptLayout | null;
};

export function isSectionedPastPaper(
  session: Pick<PastPaperSession, "section"> | Pick<TheoryPastPaperSession, "section">,
): session is { section: PastPaperSectionState } {
  return session.section?.mode === "sectioned";
}

export type AnyPastPaperSession = PastPaperSession | TheoryPastPaperSession;

export function isTheoryPastPaper(session: AnyPastPaperSession): session is TheoryPastPaperSession {
  return session.delivery === "theory";
}

export function pastPaperQuestionAnswered(item: PastPaperSession["questions"][number]) {
  if (item.itemType === "theory") {
    const nodes = (item.theoryNodes ?? []).filter((node) => node.answerable);
    if (nodes.length === 0) return Boolean(item.responses?.[""]?.text.trim());
    return nodes.some((node) => Boolean(item.responses?.[node.key]?.text.trim()));
  }
  return Boolean(item.selection);
}

export function pastPaperCounts(questions: PastPaperSession["questions"]) {
  return questions.reduce((counts, item) => {
    const isAnswered = pastPaperQuestionAnswered(item);
    return {
      answered: counts.answered + (isAnswered ? 1 : 0),
      unanswered: counts.unanswered + (isAnswered ? 0 : 1),
      flagged: counts.flagged + (item.flagged ? 1 : 0),
    };
  }, { answered: 0, unanswered: 0, flagged: 0 });
}

export type MixedPaperSection = {
  id: "objective" | "theory";
  format: "objective" | "theory";
  /** Absolute indices into session.questions */
  indices: number[];
};

/** Group mixed-paper questions as Objective / Theory when no official section labels exist. */
export function mixedPaperSections(questions: PastPaperSession["questions"]): MixedPaperSection[] {
  const objective: number[] = [];
  const theory: number[] = [];
  questions.forEach((item, index) => {
    if (item.itemType === "theory") theory.push(index);
    else objective.push(index);
  });
  const sections: MixedPaperSection[] = [];
  if (objective.length) sections.push({ id: "objective", format: "objective", indices: objective });
  if (theory.length) sections.push({ id: "theory", format: "theory", indices: theory });
  return sections;
}

export function isMixedPastPaperSession(session: PastPaperSession) {
  if (session.paper.paperType === "mixed") return true;
  const sections = mixedPaperSections(session.questions);
  return sections.length > 1;
}

export function skippedSectionB(session: PastPaperSession) {
  return session.status === "submitted" &&
    session.section?.activeSection === "done" &&
    session.section.sectionBExpiresAt === null;
}

export function sectionProgress(
  questions: PastPaperSession["questions"],
  indices: readonly number[],
) {
  return indices.reduce(
    (counts, index) => {
      const item = questions[index];
      if (!item) return counts;
      const answered = pastPaperQuestionAnswered(item);
      return {
        answered: counts.answered + (answered ? 1 : 0),
        unanswered: counts.unanswered + (answered ? 0 : 1),
        flagged: counts.flagged + (item.flagged ? 1 : 0),
        started: counts.started || answered || item.flagged,
      };
    },
    { answered: 0, unanswered: 0, flagged: 0, started: false },
  );
}

export function theoryQuestionAnswered(question: TheoryPastPaperQuestion) {
  const nodes = question.question.nodes.filter((node) => node.answerable);
  return nodes.length > 0 && nodes.every((node) => Boolean(question.responses[node.key]?.text.trim()));
}

export function theoryQuestionIncluded(question: TheoryPastPaperQuestion) {
  return question.included !== false;
}

export function parseTheoryChoiceGroups(value: unknown): TheoryChoiceGroup[] {
  return (Array.isArray(value) ? value : []).flatMap((raw) => {
    const row = raw as Record<string, unknown> | null;
    return row && Array.isArray(row.questionIds) && Number(row.pick) > 0
      ? [{ label: String(row.label ?? ""), pick: Number(row.pick), questionIds: row.questionIds.map(String) }]
      : [];
  });
}

/** The separate choice a question belongs to, with how many are already chosen in it. */
export function theoryChoiceGroup(session: Pick<TheoryPastPaperSession, "paper" | "questions">, questionId: string) {
  const group = session.paper.questionSelectionConfig?.groups?.find((item) => item.questionIds.includes(questionId));
  if (!group) return null;
  return {
    ...group,
    selected: session.questions.filter((question) => group.questionIds.includes(question.question.questionId) && theoryQuestionIncluded(question)).length,
  };
}

export function theorySelectionTarget(paper: TheoryPastPaperSession["paper"], questionCount: number) {
  const config = paper.questionSelectionConfig;
  if (paper.questionSelectionRule === "answer_any") return config?.count ?? 0;
  if (paper.questionSelectionRule === "required_plus_any") {
    return (config?.requiredQuestionIds?.length ?? 0) + (config?.additionalCount ?? 0);
  }
  return questionCount;
}

export function theoryPastPaperCounts(questions: TheoryPastPaperQuestion[]) {
  return questions.reduce((counts, question) => {
    const flagged = counts.flagged + (question.flagged ? 1 : 0);
    if (!theoryQuestionIncluded(question)) return { ...counts, flagged };
    const answered = theoryQuestionAnswered(question);
    return {
      answered: counts.answered + (answered ? 1 : 0),
      unanswered: counts.unanswered + (answered ? 0 : 1),
      flagged,
      selected: counts.selected + 1,
    };
  }, { answered: 0, unanswered: 0, flagged: 0, selected: 0 });
}
