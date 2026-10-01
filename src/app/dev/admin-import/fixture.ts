import type { ImportBatchRecord } from "@/lib/import/import-batch-supabase";
import type { ExtractedQuestion } from "@/lib/import/docx/extract";

const PAPER = "23000000-0000-4000-8000-000000000030";
const BATCH = "23000000-0000-4000-8000-000000000040";
const ITEM_A = "23000000-0000-4000-8000-000000000041";
const ITEM_B = "23000000-0000-4000-8000-000000000042";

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
      answerConfirmed: true,
      warnings: [],
      resolvedWarnings: [],
      reviewState: "approved",
      duplicateMatches: [],
      duplicateDecision: null,
      linkedQuestionId: null,
      savedQuestionId: null,
      reviewHistory: [],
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
      updatedAt: "2026-09-30T10:00:00.000Z",
    },
  ],
};

export const DEV_IMPORT_PAPERS = [{ id: PAPER, title: "Social Studies · 2022 · Objective" }];
export const DEV_IMPORT_TOPICS = [{ id: "23000000-0000-4000-8000-000000000020", name: "Governance" }];
