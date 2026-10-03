import type { ImportBatchRecord } from "@/lib/import/import-batch-supabase";
import type { ExtractedQuestion } from "@/lib/import/docx/extract";

const PAPER = "23000000-0000-4000-8000-000000000030";
const BATCH = "23000000-0000-4000-8000-000000000040";
const ITEM_A = "23000000-0000-4000-8000-000000000041";
const ITEM_B = "23000000-0000-4000-8000-000000000042";
const ITEM_C = "23000000-0000-4000-8000-000000000043";

function extracted(partial: Partial<ExtractedQuestion> = {}): ExtractedQuestion {
  return {
    sequence: 1,
    sourceNumber: 1,
    sourceLabel: "1.",
    numbering: "word_list",
    stem: "Which practice promotes national integration?",
    statements: [],
    questionText: "Which practice promotes national integration?",
    options: [
      { label: "A", text: "Tribalism", paragraph: 2, evidence: [] },
      { label: "B", text: "Tolerance", paragraph: 3, evidence: ["bold"] },
    ],
    answer: { status: "candidate", label: "B", optionIndex: 1, basis: "formatting", evidence: "Bold option" },
    explanation: "Tolerance helps unity.",
    metadata: {},
    paragraphs: { question: 1, all: [1, 2, 3] },
    unsupported: [],
    warnings: [],
    reviewStatus: "needs_confirmation",
    ...partial,
  };
}

export const DEV_IMPORT_FIXTURE: ImportBatchRecord = {
  id: BATCH,
  status: "in_review",
  sourceFilename: "fixture-sample.docx",
  sourceBytes: 2048,
  sourceSha256: "b".repeat(64),
  examPaperId: PAPER,
  paperTitle: "Social Studies · 2022 · Objective",
  paperSubject: "Social Studies",
  paperYear: 2022,
  paperType: "objective",
  progress: null,
  summary: { questions: 2 },
  paperSuggestions: [],
  rejectionCode: null,
  rejectionMessage: null,
  createdAt: "2026-09-30T10:00:00.000Z",
  updatedAt: "2026-09-30T10:00:00.000Z",
  items: [
    {
      id: ITEM_A,
      batchId: BATCH,
      sequence: 1,
      sourceNumber: 1,
      extracted: extracted(),
      working: {
        questionText: "Which practice promotes national integration?",
        options: [
          { label: "A", text: "Tribalism" },
          { label: "B", text: "Tolerance" },
        ],
        correctOptionLabel: "B",
        explanation: "Tolerance helps unity.",
        topicId: null,
        difficulty: null,
        sourceLabel: "1.",
      },
      answerConfirmed: false,
      warnings: [{ code: "missing_explanation", severity: "warning", message: "No explanation follows this question." }],
      resolvedWarnings: [],
      reviewState: "pending",
      duplicateMatches: [],
      duplicateDecision: null,
      linkedQuestionId: null,
      savedQuestionId: null,
      reviewHistory: [],
      heldForReview: false,
      updatedAt: "2026-09-30T10:00:00.000Z",
    },
    {
      id: ITEM_B,
      batchId: BATCH,
      sequence: 2,
      sourceNumber: 2,
      extracted: extracted({
        sequence: 2,
        sourceNumber: 2,
        stem: "Citizenship duty",
        questionText: "Citizenship duty",
      }),
      working: {
        questionText: "Citizenship duty",
        options: [
          { label: "A", text: "Pay tax" },
          { label: "B", text: "Ignore laws" },
        ],
        correctOptionLabel: "A",
        explanation: null,
        topicId: null,
        difficulty: null,
        sourceLabel: "2.",
      },
      answerConfirmed: false,
      warnings: [],
      resolvedWarnings: [],
      reviewState: "pending",
      duplicateMatches: [],
      duplicateDecision: null,
      linkedQuestionId: null,
      savedQuestionId: null,
      reviewHistory: [],
      heldForReview: false,
      updatedAt: "2026-09-30T10:00:00.000Z",
    },
    {
      id: ITEM_C,
      batchId: BATCH,
      sequence: 40,
      sourceNumber: 40,
      extracted: extracted({
        sequence: 40,
        sourceNumber: 40,
        stem: "Which of the following measures is put in place to settle quarrels in the society?",
        questionText: "Which of the following measures is put in place to settle quarrels in the society?",
        explanation: null,
        options: [
          { label: "A", text: "Litigation", paragraph: 2, evidence: [] },
          { label: "B", text: "Arbitration", paragraph: 3, evidence: ["bold"] },
          { label: "C", text: "Instigation", paragraph: 4, evidence: [] },
          { label: "D", text: "Revolution", paragraph: 5, evidence: [] },
        ],
      }),
      working: {
        questionText: "Which of the following measures is put in place to settle quarrels in the society?",
        options: [
          { label: "A", text: "Litigation" },
          { label: "B", text: "Arbitration" },
          { label: "C", text: "Instigation" },
          { label: "D", text: "Revolution" },
        ],
        correctOptionLabel: "B",
        explanation: "Arbitration settles a dispute by having the parties choose a neutral third person.",
        topicId: null,
        difficulty: null,
        sourceLabel: "40.",
      },
      answerConfirmed: true,
      warnings: [],
      resolvedWarnings: ["missing_explanation"],
      reviewState: "saved",
      duplicateMatches: [],
      duplicateDecision: "new",
      linkedQuestionId: null,
      savedQuestionId: "23000000-0000-4000-8000-000000000050",
      reviewHistory: [],
      heldForReview: false,
      updatedAt: "2026-09-30T10:05:00.000Z",
    },
  ],
};

export const DEV_IMPORT_PAPERS = [{ id: PAPER, title: "Social Studies · 2022 · Objective" }];
export const DEV_IMPORT_TOPICS = [{ id: "23000000-0000-4000-8000-000000000020", name: "Governance" }];
