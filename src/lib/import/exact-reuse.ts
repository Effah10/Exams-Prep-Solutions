export type ImportWorkingOption = { label: string; text: string };

export type ImportWorking = {
  questionText: string;
  options: ImportWorkingOption[];
  correctOptionLabel: string | null;
  explanation?: string | null;
  topicId?: string | null;
  difficulty?: string | null;
  sourceLabel?: string | null;
};

export type ImportDuplicateMatch = {
  targetType: "bank_question" | "import_item";
  questionId?: string;
  itemId?: string;
  preview: string;
  kind: "exact" | "possible" | "batch_exact";
  score?: number;
};

export type BankReuseCandidate = {
  id: string;
  subjectId: string;
  questionType: string;
  questionText: string;
  options: ImportWorkingOption[];
  correctOptionLabel: string | null;
  preview: string;
};

export type ExactReusePreviewRow = {
  itemId: string;
  sourceNumber: number | null;
  itemKind: "objective" | "theory";
  stemPreview: string;
  bankQuestionId: string;
  bankPreview: string;
  correctLabel: string | null;
  bankCorrectLabel: string | null;
  alreadyOnLinkedPaper: boolean;
};

export type ExactReuseRejectReason =
  | "saved"
  | "no_exact"
  | "ambiguous"
  | "answer_mismatch"
  | "type_mismatch"
  | "subject_mismatch"
  | "stem_mismatch"
  | "options_mismatch"
  | "missing_answer"
  | "theory_unsupported"
  | "conflict";

function normalizeImportText(value: string) {
  return value
    .toLowerCase()
    .replace(/\*\*|__|\*|_/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function optionSignature(options: ImportWorkingOption[]) {
  return [...options]
    .map((option) => `${option.label}:${normalizeImportText(option.text)}`)
    .sort()
    .join("|");
}

function exactDuplicateKey(subjectId: string, questionText: string, options: ImportWorkingOption[]) {
  return `${subjectId}::${normalizeImportText(questionText)}::${optionSignature(options)}`;
}

/** Exact stem+options key plus correct-answer check. Similarity scores never qualify. */
export function verifiedExactBankReuse(input: {
  subjectId: string;
  itemKind: "objective" | "theory" | null | undefined;
  working: ImportWorking;
  matches: ImportDuplicateMatch[];
  bankById: Map<string, BankReuseCandidate>;
}): { ok: true; bank: BankReuseCandidate } | { ok: false; reason: ExactReuseRejectReason } {
  if (input.itemKind === "theory") return { ok: false, reason: "theory_unsupported" };
  const exact = input.matches.filter(
    (match) => match.kind === "exact" && match.targetType === "bank_question" && match.questionId,
  );
  if (!exact.length) return { ok: false, reason: "no_exact" };
  const uniqueIds = [...new Set(exact.map((match) => String(match.questionId)))];
  if (uniqueIds.length !== 1) return { ok: false, reason: "ambiguous" };
  const bank = input.bankById.get(uniqueIds[0]!);
  if (!bank) return { ok: false, reason: "no_exact" };
  if (bank.subjectId !== input.subjectId) return { ok: false, reason: "subject_mismatch" };
  if (bank.questionType !== "objective") return { ok: false, reason: "type_mismatch" };

  const itemKey = exactDuplicateKey(input.subjectId, input.working.questionText, input.working.options);
  const bankKey = exactDuplicateKey(bank.subjectId, bank.questionText, bank.options);
  if (itemKey !== bankKey) {
    if (normalizeImportText(input.working.questionText) !== normalizeImportText(bank.questionText)) {
      return { ok: false, reason: "stem_mismatch" };
    }
    if (optionSignature(input.working.options) !== optionSignature(bank.options)) {
      return { ok: false, reason: "options_mismatch" };
    }
    return { ok: false, reason: "conflict" };
  }

  const itemAnswer = (input.working.correctOptionLabel ?? "").trim().toUpperCase();
  const bankAnswer = (bank.correctOptionLabel ?? "").trim().toUpperCase();
  if (!itemAnswer || !bankAnswer) return { ok: false, reason: "missing_answer" };
  if (itemAnswer !== bankAnswer) return { ok: false, reason: "answer_mismatch" };

  return { ok: true, bank };
}

export function reuseStateLabel(input: {
  reviewState: string;
  savedQuestionId: string | null;
  duplicateDecision: string | null;
  hasExactMatch: boolean;
}): "saved_from_import" | "awaiting_reuse" | "awaiting_new_save" {
  if (input.reviewState === "saved" && input.savedQuestionId) return "saved_from_import";
  if (input.hasExactMatch && input.duplicateDecision !== "new" && input.duplicateDecision !== "link_existing") {
    return "awaiting_reuse";
  }
  return "awaiting_new_save";
}
