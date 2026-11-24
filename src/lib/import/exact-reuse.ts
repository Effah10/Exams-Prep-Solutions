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

export type TheoryReuseDetails = {
  /** Ordered stableKey|prompt|marks. */
  parts: string;
  /** Ordered stableKey|normalized solution text. */
  solutions: string;
  /** Ordered partKey|pointText|marks. */
  rubric: string;
  /** Sorted unique figure/asset refs. */
  assets: string;
};

export type BankReuseCandidate = {
  id: string;
  subjectId: string;
  questionType: string;
  questionText: string;
  options: ImportWorkingOption[];
  correctOptionLabel: string | null;
  preview: string;
  /** Theory parts signature when loaded for theory reuse (stableKey|prompt). */
  theoryPartSignature?: string | null;
  /** Full theory fingerprint pieces for bank reuse (parts/solutions/rubric/assets). */
  theoryReuse?: TheoryReuseDetails | null;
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
  | "parts_mismatch"
  | "marks_mismatch"
  | "figure_mismatch"
  | "content_mismatch"
  | "missing_answer"
  | "conflict";

export type PaperNumberOccupancy = {
  questionId: string;
  preview: string;
  contentMatch: boolean;
};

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

export function normalizeTheoryPrompt(value: string) {
  return normalizeImportText(value);
}

function normalizeTheoryCompare(value: string) {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function collectAssetRefs(...texts: string[]) {
  const found = new Set<string>();
  for (const text of texts) {
    for (const match of text.matchAll(/eps-asset:([^)\s]+)/gi)) {
      const path = match[1]?.trim();
      if (path) found.add(path.toLowerCase());
    }
  }
  return [...found].sort().join("|");
}

/** Build the client-side theory reuse fingerprint used before calling the RPC. */
export function theoryReuseDetailsFromParts(input: {
  parts: { stableKey: string; prompt: string; marks?: number | null; label?: string }[];
  solutions: { key: string; text: string }[];
  rubric: { partKey: string; pointText: string; marks: number | string }[];
  assetTexts?: string[];
  assetPaths?: string[];
}): TheoryReuseDetails {
  const parts = input.parts
    .map((part) => {
      const marks = part.marks == null || Number.isNaN(Number(part.marks)) ? "" : String(part.marks);
      return `${part.stableKey}|${normalizeTheoryCompare(part.prompt)}|${marks}`;
    })
    .join("::");
  const solutions = [...input.solutions]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((row) => `${row.key}|${normalizeTheoryCompare(row.text)}`)
    .join("::");
  const rubric = input.rubric
    .map((row) => `${normalizeTheoryCompare(row.partKey)}|${normalizeTheoryCompare(row.pointText)}|${normalizeTheoryCompare(String(row.marks))}`)
    .join("::");
  const fromText = collectAssetRefs(...(input.assetTexts ?? []));
  const fromPaths = [...new Set((input.assetPaths ?? []).map((path) => path.toLowerCase()).filter(Boolean))].sort().join("|");
  const assets = [fromText, fromPaths].filter(Boolean).join("|");
  return { parts, solutions, rubric, assets };
}

/** Exact stem+options+answer for objective; full theory fingerprint for theory reuse. */
export function verifiedExactBankReuse(input: {
  subjectId: string;
  itemKind: "objective" | "theory" | null | undefined;
  working: ImportWorking;
  matches: ImportDuplicateMatch[];
  bankById: Map<string, BankReuseCandidate>;
  theoryPartSignature?: string | null;
  theoryReuse?: TheoryReuseDetails | null;
}): { ok: true; bank: BankReuseCandidate } | { ok: false; reason: ExactReuseRejectReason } {
  const exact = input.matches.filter(
    (match) => match.kind === "exact" && match.targetType === "bank_question" && match.questionId,
  );
  if (!exact.length) return { ok: false, reason: "no_exact" };
  const uniqueIds = [...new Set(exact.map((match) => String(match.questionId)))];
  if (uniqueIds.length !== 1) return { ok: false, reason: "ambiguous" };
  const bank = input.bankById.get(uniqueIds[0]!);
  if (!bank) return { ok: false, reason: "no_exact" };
  if (bank.subjectId !== input.subjectId) return { ok: false, reason: "subject_mismatch" };

  if (input.itemKind === "theory") {
    if (bank.questionType !== "theory") return { ok: false, reason: "type_mismatch" };
    if (normalizeTheoryPrompt(input.working.questionText) !== normalizeTheoryPrompt(bank.questionText)) {
      return { ok: false, reason: "stem_mismatch" };
    }
    const itemParts = (input.theoryPartSignature ?? input.theoryReuse?.parts ?? "").trim();
    const bankParts = (bank.theoryPartSignature ?? bank.theoryReuse?.parts ?? "").trim();
    if (itemParts !== bankParts) {
      return { ok: false, reason: "parts_mismatch" };
    }
    const itemReuse = input.theoryReuse;
    const bankReuse = bank.theoryReuse;
    if (itemReuse && bankReuse) {
      if (itemReuse.solutions !== bankReuse.solutions) return { ok: false, reason: "answer_mismatch" };
      if (itemReuse.rubric !== bankReuse.rubric) return { ok: false, reason: "marks_mismatch" };
      if (itemReuse.assets !== bankReuse.assets) return { ok: false, reason: "figure_mismatch" };
      if (itemReuse.parts !== bankReuse.parts) return { ok: false, reason: "parts_mismatch" };
    } else if (itemReuse || bankReuse) {
      // One side has full details and the other does not — require review.
      return { ok: false, reason: "content_mismatch" };
    }
    return { ok: true, bank };
  }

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

/** Unresolved paper-number collision: exact content match can reuse; differing content needs an explicit decision. */
export function paperOccupancyReadyState(occupancy: PaperNumberOccupancy | null | undefined, duplicateDecision: string | null) {
  if (!occupancy) return null;
  if (duplicateDecision === "link_existing" || duplicateDecision === "new") return null;
  return occupancy.contentMatch ? ("awaiting_reuse" as const) : ("number_occupied" as const);
}
