import type { ImportBatchRecord } from "@/lib/import/import-batch-supabase";
import type { ExtractedQuestion } from "@/lib/import/docx/extract";
import { theorySuggestionRevision } from "@/lib/import/theory-review-status";
import type { TheoryContentPart, TheoryWorkingTree } from "@/lib/import/theory-stage";

const PAPER = "23000000-0000-4000-8000-000000000130";
const BATCH = "23000000-0000-4000-8000-000000000140";
const SECTION = "23000000-0000-4000-8000-000000000150";
const SAVED_SECTION = "23000000-0000-4000-8000-000000000151";

function extracted(text: string, number: number): ExtractedQuestion {
  return {
    sequence: number,
    sourceNumber: number,
    sourceLabel: `${number}.`,
    numbering: "word_list",
    stem: text,
    statements: [],
    questionText: text,
    options: [],
    answer: { status: "missing", label: null, optionIndex: null, basis: null, evidence: "" },
    explanation: null,
    metadata: {},
    paragraphs: { question: 1, all: [1] },
    unsupported: [],
    warnings: [],
    reviewStatus: "needs_confirmation",
  };
}

function tree(prompt: string, sourceLabel: string, parts: TheoryContentPart[] = [], suggestion?: string): TheoryWorkingTree {
  return {
    prompt,
    sourceLabel,
    parts,
    ...(suggestion ? { suggestion: { blocks: [{ text: suggestion }] } } : {}),
    approvals: {},
    rubric: [],
    rubricApproval: null,
  };
}

function part(stableKey: string, label: string, prompt: string, parts: TheoryContentPart[] = []): TheoryContentPart {
  return { stableKey, label, prompt, order: 1, marks: null, parts };
}

function item(
  sequence: number,
  prompt: string,
  extra: Partial<ImportBatchRecord["items"][number]> & { theory: TheoryWorkingTree; sectionId: string },
): ImportBatchRecord["items"][number] {
  return {
    id: `23000000-0000-4000-8000-00000000016${sequence}`,
    batchId: BATCH,
    sequence,
    sourceNumber: sequence,
    extracted: extracted(prompt, sequence),
    working: {
      questionText: prompt,
      options: [],
      correctOptionLabel: null,
      explanation: null,
      topicId: null,
      difficulty: null,
      sourceLabel: `${sequence}.`,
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
    itemKind: "theory",
    theoryCanSave: false,
    updatedAt: "2026-10-11T10:00:00.000Z",
    ...extra,
    theoryExtracted: structuredClone(extra.theory),
    paperNumberOccupancy: extra.paperNumberOccupancy ?? null,
  };
}

const suggestion = "Time management: use time with care.\nReading: widen understanding of the subject.";
const flat = tree("Discuss five ways an individual can develop their capabilities.", "1.", [], suggestion);
const nested = tree("2.", "2.", [
  part("a", "a", "a", [
    part("a/i", "i", "Explain one local example."),
    part("a/ii", "ii", "Explain one national example."),
  ]),
  part("b", "b", "State two results of that choice."),
]);
const approved = tree("Describe one institution that settles disputes.", "3.", [], "Arbitration brings both sides to a neutral person.");
approved.approvals.root = { by: "reviewer", at: "2026-10-11T09:30:00.000Z", revision: theorySuggestionRevision(approved, "root") };
const withRubric = tree("Outline two duties of a citizen.", "4.", [], "Pay tax and obey the law.");
withRubric.rubric = [
  { partKey: "", pointText: "Names a real duty", marks: 2 },
  { partKey: "", pointText: "Explains how it helps the community", marks: 3 },
];
const blocked = tree("Discuss one individual contribution.", "5.", [], "A nation contributed.");
const ready = tree("Give two reasons for keeping a clean environment.", "6.", [], "Health and shared public space.");
ready.approvals.root = { by: "reviewer", at: "2026-10-11T09:40:00.000Z", revision: theorySuggestionRevision(ready, "root") };
const saved = tree("State one benefit of vocational training.", "7.", [], "It improves employability.");
saved.approvals.root = { by: "reviewer", at: "2026-10-11T09:45:00.000Z", revision: theorySuggestionRevision(saved, "root") };

export const DEV_THEORY_IMPORT_FIXTURE: ImportBatchRecord = {
  id: BATCH,
  status: "in_review",
  sourceFilename: "2022 Theory review fixture.docx",
  sourceBytes: 2048,
  sourceSha256: "c".repeat(64),
  examPaperId: null,
  paperTitle: "Social Studies · 2022 · Theory",
  paperSubject: "Social Studies",
  paperYear: 2022,
  paperType: "theory",
  paperSession: null,
  paperStatus: null,
  documentKind: "theory",
  documentRole: null,
  questionsAttachedToPaper: false,
  hasPaperLink: false,
  extractedAt: "2026-10-11T10:00:00.000Z",
  answerKey: null,
  answerMatchSummary: null,
  progress: null,
  summary: { questions: 7 },
  paperSuggestions: [],
  rejectionCode: null,
  rejectionMessage: null,
  reviewerNames: { reviewer: "Ama Mensah" },
  createdAt: "2026-10-11T10:00:00.000Z",
  updatedAt: "2026-10-11T10:00:00.000Z",
  sections: [
    {
      id: SECTION,
      batchId: BATCH,
      kind: "theory",
      ordinal: 1,
      sourceLabel: "Theory",
      sourceTitle: "The environment",
      detected: {
        subject: "Social Studies",
        year: "2022",
        paperNumber: null,
        examBody: null,
        paperType: null,
        sharedPrompts: [],
        durationMinutes: null,
        marks: null,
        selectionRule: null,
        instructions: null,
        proposalConfident: false,
        sectionPrompts: [],
      },
      examPaperId: null,
      paperTitle: null,
      linkedPaper: null,
    },
    {
      id: SAVED_SECTION,
      batchId: BATCH,
      kind: "theory",
      ordinal: 2,
      sourceLabel: "Theory",
      sourceTitle: "Saved section",
      detected: {
        subject: "Social Studies",
        year: "2022",
        paperNumber: "2",
        examBody: null,
        paperType: "theory",
        sharedPrompts: [],
        durationMinutes: null,
        marks: null,
        selectionRule: null,
        instructions: null,
        proposalConfident: false,
        sectionPrompts: [],
      },
      examPaperId: PAPER,
      paperTitle: "Social Studies theory draft",
      linkedPaper: {
        id: PAPER,
        title: "Social Studies theory draft",
        subject: "Social Studies",
        year: 2022,
        paperType: "theory",
        paperNumber: null,
        examBody: "WAEC",
        session: null,
        durationMinutes: 90,
        expectedQuestionCount: 10,
        questionCount: 10,
      },
    },
  ],
  items: [
    item(1, flat.prompt, { sectionId: SECTION, theory: flat, theoryExtracted: flat }),
    item(2, nested.prompt, {
      sectionId: SECTION,
      theory: nested,
      theoryExtracted: nested,
      warnings: [
        { code: "missing_stem", severity: "warning", message: "No stem was extracted above the parts. Review each part before saving." },
        { code: "missing_part_prompt_a", severity: "warning", message: "Part a has no text of its own. Review its subparts before saving." },
      ] as unknown as ImportBatchRecord["items"][number]["warnings"],
    }),
    item(3, approved.prompt, { sectionId: SECTION, theory: approved, theoryExtracted: approved }),
    item(4, withRubric.prompt, { sectionId: SECTION, theory: withRubric, theoryExtracted: withRubric }),
    item(5, blocked.prompt, {
      sectionId: SECTION,
      theory: blocked,
      theoryExtracted: blocked,
      warnings: [{ code: "prompt_answer_scope_mismatch", severity: "warning", message: "The prompt and suggested-answer heading use different scopes (individual versus nation). Preserve the source and confirm the association." }] as unknown as ImportBatchRecord["items"][number]["warnings"],
    }),
    item(6, ready.prompt, { sectionId: SAVED_SECTION, theory: ready, theoryExtracted: ready, reviewState: "approved", theoryCanSave: true }),
    item(7, saved.prompt, {
      sectionId: SAVED_SECTION,
      theory: saved,
      theoryExtracted: saved,
      reviewState: "saved",
      savedQuestionId: "23000000-0000-4000-8000-000000000170",
      duplicateDecision: "new",
    }),
  ],
};

export const DEV_THEORY_IMPORT_PAPERS = [
  { id: PAPER, title: "Social Studies theory draft", paperType: "theory", subjectId: "23000000-0000-4000-8000-000000000010", subjectName: "Social Studies", year: 2022, paperNumber: "2", examBody: "WAEC" },
];

export const DEV_THEORY_IMPORT_SUBJECTS = [{ id: "23000000-0000-4000-8000-000000000010", name: "Social Studies" }];
