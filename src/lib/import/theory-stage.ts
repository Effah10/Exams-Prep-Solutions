import { workingFromExtracted, type ImportWorkingAsset } from "./batch-rules.ts";
import { isImportWarningResolved } from "./warning-identity.ts";
import type { PaperSuggestion } from "./docx/extract.ts";
import type { PaperExtractionResult, PaperSection } from "./docx/paper.ts";
import type { ExtractedTheoryQuestion, SuggestedAnswer, TheoryPart } from "./docx/theory.ts";
import { marksForEachQuestion, withPrintedMarks } from "./printed-marks.ts";
import { looksLikePassageInstruction, recoverImportedInstructions } from "./exam-instructions.ts";

/** Content the staging RPC accepts. Approvals and rubric are never sent here. */
export type TheorySuggestionContent = { blocks: { text: string }[] };

export type TheoryContentPart = {
  stableKey: string;
  label: string;
  prompt: string;
  order: number;
  /** Printed or entered part marks. Null means unknown. Never estimated here. */
  marks: number | null;
  parts: TheoryContentPart[];
  suggestion?: TheorySuggestionContent;
};

export type TheoryContentTree = {
  prompt: string;
  sourceLabel: string | null;
  /** Source section identity from the document (e.g. SECTION A — …). Independent of paper type. */
  section?: string | null;
  /** Explicit question total. Null or omitted means unknown. Never inferred. */
  totalMarks?: number | null;
  parts: TheoryContentPart[];
  suggestion?: TheorySuggestionContent;
};

export type TheoryApproval = { by: string; at: string; revision: string };

export type TheoryRubricPoint = { partKey: string; pointText: string; marks: number };

export type TheoryWorkingTree = TheoryContentTree & {
  approvals: Record<string, TheoryApproval>;
  rubric: TheoryRubricPoint[];
  rubricApproval: TheoryApproval | null;
  /** Staff-attached or recovered figures keyed by source paragraph. */
  assets?: ImportWorkingAsset[];
};

export type TheoryDetected = {
  subject: string | null;
  year: string | null;
  paperNumber: string | null;
  examBody: string | null;
  paperType: string | null;
  sharedPrompts: string[];
  durationMinutes: number | null;
  marks: number | null;
  selectionRule: string | null;
  instructions: string | null;
  proposalConfident: boolean;
  sectionPrompts: { label: string; title: string | null; prompts: string[] }[];
};

export type TheoryStageSection = {
  kind: "objective" | "theory";
  ordinal: number;
  sourceLabel: string | null;
  sourceTitle: string | null;
  detected: TheoryDetected;
};

export type TheoryStageItem = {
  sequence: number;
  sourceNumber: number | null;
  sectionOrdinal: number;
  extracted: TheoryContentTree;
  warnings: { code: string; severity: string; message?: string }[];
};

export type PaperImportPlan = {
  sections: TheoryStageSection[];
  theoryItems: TheoryStageItem[];
  objectiveItems: ReturnType<typeof objectiveStageItem>[];
  summary: { objectiveQuestions: number; theoryQuestions: number };
  paperSuggestions: PaperSuggestion[];
  format: PaperExtractionResult["format"];
};

const LABEL_KEY = /^[a-z0-9][a-z0-9_-]{0,40}$/;

export function paperHasTheorySection(result: PaperExtractionResult) {
  return result.sections.some((section) => section.kind === "theory");
}

/** Detected values are proposals. They are not written onto a paper until an administrator confirms them. */
export function detectedMetadata(suggestions: PaperSuggestion[], sharedPrompts: string[] = []): TheoryDetected {
  const detected = (field: PaperSuggestion["field"]) => {
    const match = suggestions.find((suggestion) => suggestion.field === field && suggestion.source === "detected" && suggestion.value?.trim());
    return match?.value?.trim() || null;
  };
  const duration = detected("duration");
  const durationMinutes = duration && /^\d+$/.test(duration) ? Number(duration) : null;
  const fromShared = recoverImportedInstructions(null, sharedPrompts);
  const instructions = fromShared || recoverImportedInstructions(detected("instructions"), []) || null;
  return {
    subject: detected("subject"),
    year: detected("year"),
    paperNumber: detected("paper_number"),
    examBody: detected("exam"),
    paperType: detected("paper_type"),
    sharedPrompts: sharedPrompts.map((prompt) => prompt.trim()).filter(Boolean),
    durationMinutes,
    marks: null,
    selectionRule: null,
    instructions,
    proposalConfident: false,
    sectionPrompts: [],
  };
}

export function theoryTreeFromQuestion(question: ExtractedTheoryQuestion): TheoryContentTree {
  const suggestion = suggestionContent(question.suggestedAnswer);
  const tree: TheoryContentTree = {
    prompt: presentPrompt(question.prompt, question.sourceLabel ?? ""),
    sourceLabel: question.sourceLabel,
    section: question.section,
    totalMarks: null,
    parts: question.parts.map((part, index) => contentPart(part, null, index)),
  };
  if (suggestion) tree.suggestion = suggestion;
  return tree;
}

export function buildPaperImportPlan(result: PaperExtractionResult): PaperImportPlan {
  if (!paperHasTheorySection(result)) {
    throw new Error("theory_section_required");
  }
  let sequence = 1;
  const sections: TheoryStageSection[] = [];
  const theoryItems: TheoryStageItem[] = [];
  const objectiveItems: PaperImportPlan["objectiveItems"] = [];
  const suggestions: PaperSuggestion[] = [];

  result.sections.forEach((section, index) => {
    const ordinal = index + 1;
    const shared = section.kind === "theory" ? section.extraction.sharedPrompts.map((block) => block.text) : [];
    sections.push({
      kind: section.kind,
      ordinal,
      sourceLabel: clip(section.heading?.text ?? (section.kind === "theory" ? "Theory" : "Objective"), 40),
      sourceTitle: clip(sectionTitle(section), 180),
      detected: {
        ...detectedMetadata(section.kind === "theory" ? section.extraction.paperSuggestions : section.extraction.paperSuggestions, shared),
        sectionPrompts: section.kind === "theory"
          ? section.extraction.sections.map((part) => {
              const prompts = part.sharedPrompts.map((block) => block.text.trim()).filter(Boolean);
              const first = section.extraction.questions.find((question) => question.section?.toUpperCase().includes(`SECTION ${part.label}`));
              const stem = first?.prompt.split(/\n+/)[0]?.trim() ?? "";
              if (stem && looksLikePassageInstruction(stem) && !prompts.includes(stem)) prompts.push(stem);
              return { label: part.label, title: part.title, prompts };
            })
          : [],
      },
    });
    suggestions.push(...(section.kind === "theory" ? section.extraction.paperSuggestions : section.extraction.paperSuggestions));
    if (section.kind === "objective") {
      for (const question of section.extraction.questions) {
        objectiveItems.push(objectiveStageItem(question, sequence, ordinal));
        sequence += 1;
      }
      return;
    }
    const instructions = section.extraction.paperSuggestions.flatMap((entry) => entry.field === "instructions" && entry.value ? [entry.value] : []);
    for (const question of section.extraction.questions) {
      const own = section.extraction.sections.find((part) => question.section?.toUpperCase().includes(`SECTION ${part.label}`));
      const each = marksForEachQuestion((own?.sharedPrompts ?? []).map((block) => block.text)) ?? marksForEachQuestion([...shared, ...instructions]);
      theoryItems.push({
        sequence,
        sourceNumber: question.sourceNumber,
        sectionOrdinal: ordinal,
        extracted: withPrintedMarks(theoryTreeFromQuestion(question), each),
        warnings: [
          ...question.warnings.map((warning) => ({ code: warning.code, severity: warning.severity, message: warning.message })),
          ...missingPromptWarnings(question),
        ],
      });
      sequence += 1;
    }
  });

  return {
    sections,
    theoryItems,
    objectiveItems,
    summary: {
      objectiveQuestions: objectiveItems.length,
      theoryQuestions: theoryItems.length,
    },
    paperSuggestions: suggestions,
    format: result.format,
  };
}

export function theoryItemCanSave(item: {
  reviewState: string;
  warnings: { code: string; severity: string }[];
  resolvedWarnings: string[];
  sectionPaperId: string | null;
}) {
  if (item.reviewState !== "approved") return false;
  if (!item.sectionPaperId) return false;
  return !item.warnings.some(
    (warning) =>
      !isImportWarningResolved(warning, item.resolvedWarnings) &&
      (warning.severity === "error" || warning.code === "prompt_answer_scope_mismatch"),
  );
}

export function parseTheoryWorking(raw: unknown): TheoryWorkingTree {
  const content = parseTheoryContent(raw);
  const value = asRecord(raw);
  const assets = parseTheoryAssets(value.assets);
  return {
    ...content,
    approvals: parseApprovals(value.approvals),
    rubric: parseRubric(value.rubric),
    rubricApproval: parseApproval(value.rubricApproval),
    ...(assets.length ? { assets } : {}),
  };
}

/** Blank is unknown. A stored mark is a positive number with at most two decimal places, up to 9999.99. */
export function draftMark(text: string): { state: "empty" } | { state: "invalid" } | { state: "value"; marks: number } {
  const trimmed = text.trim();
  if (!trimmed) return { state: "empty" };
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(trimmed)) return { state: "invalid" };
  const marks = Number(trimmed);
  if (!Number.isFinite(marks) || marks <= 0 || marks > 9999.99) return { state: "invalid" };
  return { state: "value", marks };
}

/** Saved import items display the paper membership mark. Unsaved items keep the staging total. */
export function overlayCanonicalPaperMarks<T extends {
  reviewState: string;
  savedQuestionId: string | null;
  sectionId: string | null;
  theory: { totalMarks?: number | null } | null;
}>(
  items: T[],
  sections: { id: string; examPaperId: string | null }[],
  marks: ReadonlyMap<string, number | null>,
): T[] {
  const paperBySection = new Map(sections.map((section) => [section.id, section.examPaperId]));
  return items.map((item) => {
    if (item.reviewState !== "saved" || !item.theory || !item.savedQuestionId || !item.sectionId) return item;
    const paperId = paperBySection.get(item.sectionId);
    if (!paperId) return item;
    const key = `${paperId}:${item.savedQuestionId}`;
    if (!marks.has(key)) return item;
    return { ...item, theory: { ...item.theory, totalMarks: marks.get(key) ?? null } };
  });
}

/** Reads an explicit mark. Missing or invalid values stay unknown. */
export function storedMark(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    const parsed = draftMark(String(value));
    return parsed.state === "value" ? parsed.marks : null;
  }
  if (typeof value === "string") {
    const parsed = draftMark(value);
    return parsed.state === "value" ? parsed.marks : null;
  }
  return null;
}

export function setPartMarks(parts: TheoryContentPart[], stableKey: string, marks: number | null): TheoryContentPart[] {
  return parts.map((part) => {
    if (part.stableKey === stableKey) return { ...part, marks };
    if (!part.parts.length) return part;
    return { ...part, parts: setPartMarks(part.parts, stableKey, marks) };
  });
}

/** Sum of explicit part marks without counting both a parent and its marked children. */
export function partMarkRollup(parts: TheoryContentPart[]): number | null {
  let sum = 0;
  let any = false;
  for (const part of parts) {
    const child = partMarkRollup(part.parts);
    if (child != null) {
      sum += child;
      any = true;
    } else if (part.marks != null) {
      sum += part.marks;
      any = true;
    }
  }
  return any ? Math.round(sum * 100) / 100 : null;
}

export function marksConflict(total: number | null | undefined, parts: TheoryContentPart[]) {
  if (total == null) return null;
  const partSum = partMarkRollup(parts);
  if (partSum == null || partSum === total) return null;
  return { partSum, total };
}

export function correctionTree(tree: TheoryContentTree): TheoryContentTree {
  const suggestion = tree.suggestion ? { blocks: tree.suggestion.blocks.map((block) => ({ text: block.text })) } : undefined;
  const next: TheoryContentTree = {
    prompt: tree.prompt,
    sourceLabel: tree.sourceLabel,
    section: tree.section ?? null,
    totalMarks: storedMark(tree.totalMarks),
    parts: tree.parts.map(copyPart),
  };
  if (suggestion && suggestion.blocks.length) next.suggestion = suggestion;
  return next;
}

function looksLikeSourceLabelOnly(text: string, label: string | null | undefined) {
  const trimmed = text.replace(/\s+/g, " ").trim();
  if (!trimmed) return true;
  const normalisedLabel = (label ?? "").replace(/\s+/g, " ").trim();
  if (normalisedLabel && trimmed === normalisedLabel) return true;
  return /^\d{1,3}[.)]?$/.test(trimmed);
}

/** Bank / save prompt: prefer real wording over a bare source number such as "9.". */
export function theoryPromptText(tree: TheoryContentTree | null | undefined) {
  if (!tree) return "";
  const root = tree.prompt?.trim() ?? "";
  if (!looksLikeSourceLabelOnly(root, tree.sourceLabel)) return root;
  const walk = (parts: TheoryContentPart[]): string => {
    for (const part of parts) {
      const text = part.prompt?.trim() ?? "";
      if (text && text !== part.label.trim() && !looksLikeSourceLabelOnly(text, part.label)) return text;
      const nested = walk(part.parts);
      if (nested) return nested;
    }
    return "";
  };
  return walk(tree.parts) || root;
}

/** Stable key + prompt signature for verified theory reuse (order-preserving). */
export function theoryPartSignature(tree: TheoryContentTree | null | undefined): string {
  if (!tree) return "";
  const parts: string[] = [];
  const walk = (nodes: TheoryContentPart[]) => {
    for (const part of nodes) {
      parts.push(`${part.stableKey}|${(part.prompt ?? "").replace(/\s+/g, " ").trim()}`);
      if (part.parts.length) walk(part.parts);
    }
  };
  walk(tree.parts);
  return parts.join("::");
}

/** Collect ordered part / solution / asset text for the full bank-reuse fingerprint. */
export function theoryReuseScan(tree: TheoryContentTree | null | undefined) {
  const parts: { stableKey: string; prompt: string; marks: number | null; label: string }[] = [];
  const solutions: { key: string; text: string }[] = [];
  const assetTexts: string[] = [];
  const walk = (node: { stableKey?: string; prompt?: string; marks?: number | null; label?: string; suggestion?: TheorySuggestionContent; parts?: TheoryContentPart[] }, key: string) => {
    if (key) {
      parts.push({
        stableKey: key,
        prompt: node.prompt ?? "",
        marks: node.marks ?? null,
        label: node.label ?? "",
      });
    }
    assetTexts.push(node.prompt ?? "");
    if (node.suggestion?.blocks?.length) {
      const text = node.suggestion.blocks.map((block) => block.text ?? "").join("\n");
      solutions.push({ key, text });
      assetTexts.push(text);
    }
    for (const child of node.parts ?? []) walk(child, child.stableKey);
  };
  if (tree) {
    assetTexts.push(tree.prompt ?? "");
    walk(tree, "");
  }
  return { parts: parts.filter((part) => part.stableKey), solutions, assetTexts };
}

function objectiveStageItem(question: Parameters<typeof workingFromExtracted>[0], sequence: number, sectionOrdinal: number) {
  return {
    sequence,
    source_number: question.sourceNumber,
    sectionOrdinal,
    extracted: question,
    working: workingFromExtracted(question),
    answer_candidate: question.answer,
    warnings: question.warnings,
  };
}

const SCOPE_WORD = (text: string, word: "individual" | "nation") => new RegExp(`\\b${word}\\b`, "i").test(text);

function collectScopeText(tree: TheoryContentTree | null | undefined) {
  const prompts: string[] = [];
  const headings: string[] = [];
  const walk = (node: { prompt?: string; suggestion?: TheorySuggestionContent; parts?: TheoryContentPart[] }) => {
    prompts.push(node.prompt ?? "");
    const heading = node.suggestion?.blocks[0]?.text ?? "";
    if (heading) headings.push(heading);
    for (const part of node.parts ?? []) walk(part);
  };
  if (tree) walk(tree);
  return { prompts: prompts.join("\n"), headings: headings.join("\n"), combined: [...prompts, ...headings].join("\n") };
}

/** True when a prompt and a suggested-answer heading use opposite individual/nation scopes. */
export function theoryScopeMismatch(tree: TheoryContentTree | null | undefined) {
  const { prompts, headings } = collectScopeText(tree);
  return (SCOPE_WORD(prompts, "individual") && SCOPE_WORD(headings, "nation"))
    || (SCOPE_WORD(prompts, "nation") && SCOPE_WORD(headings, "individual"));
}

/** Prompt and heading text the scope correction compares. Marks and rubric are ignored. */
export function theoryScopeText(tree: TheoryContentTree | null | undefined) {
  return collectScopeText(tree).combined;
}

const GREEK_KEY_MAP: Record<string, string> = {
  "α": "alpha",
  "β": "beta",
  "γ": "gamma",
  // Some science papers use Latin gamma (U+0263) instead of Greek gamma.
  "ɣ": "gamma",
  "ɤ": "gamma",
  "δ": "delta",
};

function contentPart(part: TheoryPart, parentKey: string | null, index: number): TheoryContentPart {
  const label = part.label.trim();
  const keyLabel = GREEK_KEY_MAP[label.toLowerCase()] ?? label.toLowerCase();
  if (!LABEL_KEY.test(keyLabel)) throw new Error(`theory_label:${label}`);
  const stableKey = parentKey ? `${parentKey}/${keyLabel}` : keyLabel;
  const suggestion = suggestionContent(part.suggestedAnswer);
  const node: TheoryContentPart = {
    stableKey,
    label,
    prompt: presentPartPrompt(part.prompt, label),
    order: index + 1,
    marks: null,
    parts: part.parts.map((child, childIndex) => contentPart(child, stableKey, childIndex)),
  };
  if (suggestion) node.suggestion = suggestion;
  return node;
}

function suggestionContent(answer: SuggestedAnswer | null): TheorySuggestionContent | undefined {
  if (!answer) return undefined;
  const blocks: { text: string }[] = [];
  const heading = answer.heading?.text?.trim();
  if (heading) blocks.push({ text: heading });
  for (const block of answer.blocks) {
    const text = block.text.trim();
    if (text) blocks.push({ text });
  }
  return blocks.length ? { blocks } : undefined;
}

/** Preserve intentional paragraph breaks while tidying horizontal whitespace. */
function cleanMultilinePrompt(value: string) {
  return value
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.startsWith(":::eps-table ") ? line : line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Keep the extracted stem as-is, preserving paragraph breaks for headings, directions,
 * and passages. Part-only questions may have an empty root prompt when the source starts
 * at (a)/(b); do not invent a root sentence from the question number.
 */
function presentPrompt(value: string, _fallback: string) {
  return cleanMultilinePrompt(value);
}

/** Nested parts must keep a non-empty prompt for identity; fall back to the part label only. */
function presentPartPrompt(value: string, fallback: string) {
  const prompt = cleanMultilinePrompt(value);
  if (prompt) return prompt;
  const label = fallback.replace(/\s+/g, " ").trim();
  if (!label) throw new Error("theory_empty_prompt");
  return label;
}

function missingPromptWarnings(question: ExtractedTheoryQuestion) {
  const warnings: { code: string; severity: "warning"; message: string }[] = [];
  if (!question.prompt.trim()) {
    warnings.push({
      code: "missing_stem",
      severity: "warning",
      message: "No stem was extracted above the parts. Review each part before saving.",
    });
  }
  const walk = (parts: TheoryPart[], parent: string) => {
    for (let index = 1; index < parts.length; index += 1) {
      const previous = parts[index - 1].label.toLowerCase();
      const current = parts[index].label.toLowerCase();
      if (!/^[a-z]$/.test(previous) || !/^[a-z]$/.test(current)) continue;
      if (current.charCodeAt(0) - previous.charCodeAt(0) > 1) {
        const scope = parent ? `${parent}/` : "";
        warnings.push({
          code: `part_label_gap_${`${scope}${previous}_${current}`.replace(/[^a-z0-9]+/gi, "_")}`,
          severity: "warning",
          message: `Parts jump from (${previous}) to (${current})${parent ? ` under ${parent}` : ""}. Nothing was removed; check the source numbering before saving.`,
        });
      }
    }
    for (const part of parts) {
      const key = parent ? `${parent}/${part.label}` : part.label;
      if (!part.prompt.trim()) {
        warnings.push({
          code: `missing_part_prompt_${key.replace(/[^a-z0-9]+/gi, "_")}`,
          severity: "warning",
          message: `Part ${key} has no text of its own. Review its subparts before saving.`,
        });
      }
      walk(part.parts, key);
    }
  };
  walk(question.parts, "");
  return warnings;
}

function sectionTitle(section: PaperSection) {
  if (section.kind === "theory") {
    const titles = section.extraction.sections.map((part) => part.title).filter((title): title is string => Boolean(title));
    // A theory paper with several sections must not be labelled with only the first section title.
    if (titles.length > 1) return section.heading?.text ?? "Theory";
    return titles[0] ?? section.heading?.text ?? null;
  }
  return section.heading?.text ?? null;
}

function clip(value: string | null, max: number) {
  const text = value?.trim() ?? "";
  if (!text) return null;
  return text.length > max ? text.slice(0, max).trim() : text;
}

function copyPart(part: TheoryContentPart): TheoryContentPart {
  const suggestion = part.suggestion ? { blocks: part.suggestion.blocks.map((block) => ({ text: block.text })) } : undefined;
  const next: TheoryContentPart = {
    stableKey: part.stableKey,
    label: part.label,
    prompt: part.prompt,
    order: part.order,
    marks: storedMark(part.marks),
    parts: part.parts.map(copyPart),
  };
  if (suggestion && suggestion.blocks.length) next.suggestion = suggestion;
  return next;
}

function parseTheoryContent(raw: unknown): TheoryContentTree {
  const value = asRecord(raw);
  const suggestion = parseSuggestion(value.suggestion);
  const tree: TheoryContentTree = {
    prompt: typeof value.prompt === "string" ? value.prompt : "",
    sourceLabel: typeof value.sourceLabel === "string" ? value.sourceLabel : null,
    section: typeof value.section === "string" ? value.section : null,
    totalMarks: storedMark(value.totalMarks),
    parts: Array.isArray(value.parts) ? value.parts.map(parsePart) : [],
  };
  if (suggestion) tree.suggestion = suggestion;
  return tree;
}

function parsePart(raw: unknown): TheoryContentPart {
  const value = asRecord(raw);
  const suggestion = parseSuggestion(value.suggestion);
  const part: TheoryContentPart = {
    stableKey: typeof value.stableKey === "string" ? value.stableKey : "",
    label: typeof value.label === "string" ? value.label : "",
    prompt: typeof value.prompt === "string" ? value.prompt : "",
    order: Number(value.order) || 0,
    marks: storedMark(value.marks),
    parts: Array.isArray(value.parts) ? value.parts.map(parsePart) : [],
  };
  if (suggestion) part.suggestion = suggestion;
  return part;
}

function parseSuggestion(raw: unknown): TheorySuggestionContent | undefined {
  const value = asRecord(raw);
  if (!Array.isArray(value.blocks)) return undefined;
  const blocks = value.blocks
    .map((block) => ({ text: typeof asRecord(block).text === "string" ? String(asRecord(block).text) : "" }))
    .filter((block) => block.text.trim());
  return blocks.length ? { blocks } : undefined;
}

function parseApprovals(raw: unknown) {
  const value = asRecord(raw);
  const approvals: Record<string, TheoryApproval> = {};
  for (const [key, entry] of Object.entries(value)) {
    const approval = parseApproval(entry);
    if (approval) approvals[key] = approval;
  }
  return approvals;
}

function parseRubric(raw: unknown): TheoryRubricPoint[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    const point = asRecord(entry);
    const pointText = typeof point.pointText === "string" ? point.pointText : "";
    const marks = Number(point.marks);
    if (!pointText.trim() || !Number.isFinite(marks)) return [];
    return [{ partKey: point.partKey == null ? "" : String(point.partKey), pointText, marks }];
  });
}

function parseApproval(raw: unknown): TheoryApproval | null {
  const value = asRecord(raw);
  if (typeof value.by !== "string" || typeof value.at !== "string" || typeof value.revision !== "string") return null;
  return { by: value.by, at: value.at, revision: value.revision };
}

function parseTheoryAssets(raw: unknown): ImportWorkingAsset[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    const asset = asRecord(entry);
    const id = typeof asset.id === "string" ? asset.id : "";
    const paragraph = Number(asset.paragraph);
    const role = asset.role === "explanation" || asset.role === "shared" ? asset.role : "question";
    const alt = typeof asset.alt === "string" ? asset.alt : "";
    const mime = typeof asset.mime === "string" ? asset.mime : "application/octet-stream";
    const sourcePath = typeof asset.sourcePath === "string" ? asset.sourcePath : "";
    const storagePath = typeof asset.storagePath === "string" && asset.storagePath ? asset.storagePath : null;
    if (!id || !Number.isFinite(paragraph)) return [];
    return [{
      id,
      paragraph,
      role,
      alt,
      mime,
      sourcePath,
      storagePath,
      recovered: Boolean(asset.recovered),
      ...(asset.staffReplacement ? { staffReplacement: true } : {}),
    }];
  });
}

function asRecord(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
}
