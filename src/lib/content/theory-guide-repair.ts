/**
 * Pure engine for "Review and repair theory guides" across existing papers.
 *
 * Starts from saved question text, parts, source extracts, model answers and
 * marking points — no re-upload required unless reliable source material is
 * missing or mismatched.
 */

export type SavedTheoryPartForRepair = {
  id?: string;
  key: string; // e.g. "a.i", "b", "b.i"
  label: string | null;
  prompt: string;
  marks: number | null;
  /** Saved per-part suggested / working answer when present. */
  answer?: string | null;
};

export type SavedTheoryQuestionForRepair = {
  questionId: string;
  paperId: string;
  paperTitle: string;
  questionLabel: string; // e.g. "Q4"
  questionText: string;
  modelAnswer: string;
  points: { text: string; marks: number; partKey?: string }[];
  parts: SavedTheoryPartForRepair[];
  isApproved: boolean;
  updatedAt: string;
};

export type TheoryGuideRepairIssueCode =
  | "numbered_answers_as_subparts"
  | "heading_only_marking_points"
  | "wrong_subject_model_answer"
  | "missing_reliable_source"
  | "combined_labelled_definitions"
  | "ambiguous_labelled_definitions"
  | "incomplete_part_evidence"
  | "answers_embedded_in_prompt"
  | "ambiguous_embedded_answers"
  | "totals_mismatch";

export type TheoryGuideRepairFailureReason =
  | "mismatched_source"
  | "incomplete_guide"
  | "parts_in_use_by_attempt"
  | "rpc_missing"
  | "invalid_removal"
  | "permission"
  | "conflict"
  | "unknown";

export type TheoryGuideRepairProposal = {
  questionId: string;
  paperId: string;
  paperTitle: string;
  questionLabel: string;
  isApproved: boolean;
  status: "clear_match" | "exception";
  issues: TheoryGuideRepairIssueCode[];
  summary: string;
  requiresCorrectDocx: boolean;
  /** Original saved source shown beside the proposed correction. */
  sourceExcerpt: string;
  /** Proposed repaired structure (null when reliable source is missing). */
  proposedModelAnswer: string | null;
  /** When answers were embedded in the prompt, the cleaned student-facing question text. */
  proposedQuestionText: string | null;
  /** Each point must name its destination part when applied via collapse/split RPC. */
  proposedPoints: { text: string; marks: number; partKey?: string }[];
  proposedStudentMaximum: number | null;
  /** Surviving leaf parts that still lack trustworthy answer evidence. */
  incompletePartKeys: string[];
  /** Subpart keys to collapse into their parent prompt (e.g. b.i..b.v -> b). */
  collapseSubparts?: {
    parentKey: string;
    parentPrompt: string;
    removedSubpartKeys: string[];
    capCount: number | null;
  };
  /** Split a combined labelled-definition block across genuine sibling parts. */
  splitLabelledDefinitions?: {
    parentKey: string;
    assignments: { partKey: string; excerpt: string; marks: number | null }[];
  };
  /** Answers found inside the question prompt that should move into the marking guide. */
  embeddedAnswersInPrompt?: {
    retainedPrompt: string;
    answers: { heading: string; body: string }[];
    capCount: number | null;
  };
};

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "each", "your",
  "have", "has", "are", "was", "were", "will", "can", "may", "not", "but",
  "all", "any", "one", "two", "three", "four", "five", "six", "seven", "eight",
  "state", "explain", "describe", "define", "list", "name", "give", "write",
  "justify", "highlight", "discuss", "outline", "mention", "identify", "what",
  "which", "when", "where", "how", "why", "following", "reasons", "ways",
  "question", "part", "answer", "mark", "marks", "makes", "necessary",
]);

function stemToken(token: string): string {
  return token
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .replace(/(?:ing|tion|sion|ment|ness|ities|ity|ies|es|ed|s)$/i, "");
}

export function distinctiveStems(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length < 4 || STOP_WORDS.has(raw)) continue;
    const st = stemToken(raw);
    if (st.length >= 4 && !STOP_WORDS.has(st)) out.add(st);
  }
  return out;
}

export function sharedStemCount(a: Set<string>, b: Set<string>): number {
  let n = 0;
  for (const st of a) {
    if (b.has(st)) n += 1;
  }
  return n;
}

export function textAlignsWithTopic(topicText: string, candidate: string): boolean {
  const topic = distinctiveStems(topicText);
  const cand = distinctiveStems(candidate);
  if (cand.size === 0) return false;
  if (topic.size < 3) return cand.size > 0;
  return sharedStemCount(topic, cand) > 0;
}

/** Strong mismatch only — short rephrased rubrics must not be dropped for missing prompt stems. */
export function isMismatchedSubjectText(topicText: string, candidate: string): boolean {
  const trimmed = candidate.trim();
  if (trimmed.length < 60) return false;
  const topic = distinctiveStems(topicText);
  const cand = distinctiveStems(trimmed);
  return topic.size >= 3 && cand.size >= 4 && sharedStemCount(topic, cand) === 0;
}

const WORD_NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
};

export function extractRequestedItemCap(prompt: string): number | null {
  const m = /\b(?:any\s+)?(one|two|three|four|five|six|seven|eight|\d+)\s+(?:distinct\s+)?(?:justified\s+)?(?:reasons?|ways?|factors?|points?|functions?|uses?|effects?|causes?|advantages?|disadvantages?|benefits?|characteristics?|features?|methods?|measures?|problems?|solutions?|examples?)\b/i.exec(
    prompt,
  );
  if (!m) return null;
  const raw = m[1].toLowerCase();
  const n = WORD_NUMBERS[raw] ?? Number(raw);
  return Number.isFinite(n) && n > 0 && n <= 10 ? n : null;
}

const INTERROGATIVE_OR_COMMAND =
  /^(?:what|which|who|where|when|why|how|state|explain|describe|define|list|name|give|write|calculate|determine|derive|draw|sketch|compare|contrast|distinguish|differentiate|justify|highlight|discuss|outline|mention|identify|show|prove|find|evaluate|suggest)\b/i;

export function looksLikeMistakenAnswerSubpart(prompt: string): boolean {
  const trimmed = prompt.trim();
  if (!trimmed || trimmed.endsWith("?") || INTERROGATIVE_OR_COMMAND.test(trimmed)) return false;
  if (/^\*{1,3}[^*]{3,140}:?\*{1,3}\s*[:—–-]\s*\S|^\*{1,3}[^*]{3,140}:\*{1,3}\s+\S/.test(trimmed)) {
    return true;
  }
  if (trimmed.length >= 55 && /^[A-Z][^:.?!]{3,90}:\s+\S/.test(trimmed)) {
    return true;
  }
  return false;
}

export function cleanMarkdownHeadingForGuide(text: string): string {
  return text
    .replace(/\*{1,3}([^*]+)\*{1,3}/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export function isHeadingOnlyPointText(text: string, promptContext: string): boolean {
  const stripped = text
    .replace(/^(?:\([a-h]\)\s*|\((?:i{1,3}|iv|v|vi{0,3})\)\s*)+/i, "")
    .replace(/^Any\s+\d+\s+acceptable:\s*/i, "")
    .trim();
  if (!stripped) return true;
  if (stripped.length > 90) return false;
  if (/^(?:uses?\s+of|noble\s+gases|ways?\s+the\s+concept|reasons?\s+why|concept\s+of|precautions?\s+taken|applications?\s+of|methods?\s+farmers)\b/i.test(stripped) && !stripped.includes(";")) {
    return true;
  }
  const pStems = distinctiveStems(promptContext);
  const tStems = distinctiveStems(stripped);
  if (tStems.size > 0 && tStems.size <= 5) {
    let allInPrompt = true;
    for (const st of tStems) {
      if (!pStems.has(st)) {
        allInPrompt = false;
        break;
      }
    }
    if (allInPrompt && !stripped.includes(":") && stripped.split(/\s+/).length <= 8) return true;
  }
  return false;
}

function inferPartKeyFromPointText(text: string): string | undefined {
  const m = /^\(([a-h])\)(?:\((i{1,3}|iv|v|vi{0,3})\))?/i.exec(text.trim());
  if (!m) return undefined;
  return m[2] ? `${m[1].toLowerCase()}.${m[2].toLowerCase()}` : m[1].toLowerCase();
}

function formatPartLabel(key: string): string {
  return `(${key.split(".").join(")(")})`;
}

export function promptLabelCandidate(prompt: string): string {
  return cleanMarkdownHeadingForGuide(prompt)
    .replace(/[;:.]+$/g, "")
    .replace(/^(?:what\s+is|what\s+are|define|distinguish\s+between|explain)\s+/i, "")
    .trim();
}

/** “High Dependency Ratio: explanation…” on one line. */
const EMBEDDED_ANSWER_INLINE_RE =
  /^(?:\*{1,3})?([A-Z][A-Za-z0-9][^:\n*]{2,90})(?:\*{1,3})?\s*:\s+(\S[\s\S]*)$/;

/**
 * Standalone topic heading (no colon) used above a following explanation paragraph.
 * e.g. “High Dependency Ratio” then “The Youth without jobs…”.
 */
const EMBEDDED_STANDALONE_HEADING_RE =
  /^(?:\*{1,3})?([A-Z][A-Za-z][A-Za-z0-9'’\-]*(?:\s+[A-Za-z0-9'’\-]+){0,7})(?:\*{1,3})?\.?$/;

function isStandaloneAnswerHeading(line: string): boolean {
  const cleaned = cleanMarkdownHeadingForGuide(line.replace(/^\d+[.)]\s+/, "").trim());
  if (!cleaned || cleaned.length < 4 || cleaned.length > 80) return false;
  if (INTERROGATIVE_OR_COMMAND.test(cleaned)) return false;
  if (/[?.:;]$/.test(cleaned)) return false;
  if (!EMBEDDED_STANDALONE_HEADING_RE.test(cleaned)) return false;
  const words = cleaned.split(/\s+/);
  // Topic labels are short; long overview titles / passage sentences stay out.
  if (words.length < 1 || words.length > 8) return false;
  if (words.every((w) => w.length <= 2)) return false;
  return true;
}

function looksLikeOverviewTitle(line: string, stem: string): boolean {
  const cleaned = cleanMarkdownHeadingForGuide(line).replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned.length < 20) return false;
  if (INTERROGATIVE_OR_COMMAND.test(cleaned)) return false;
  const stemStems = distinctiveStems(stem);
  const titleStems = distinctiveStems(cleaned);
  if (stemStems.size === 0 || titleStems.size === 0) return false;
  return sharedStemCount(stemStems, titleStems) >= Math.min(3, stemStems.size);
}

/**
 * Detect marking-guide style answers mistakenly left inside the student prompt.
 * Supports both “Heading: body” lines and colon-less “Heading\nparagraph” blocks
 * (live Social Studies Q8). Preserves genuine passages/case studies.
 */
export function extractEmbeddedAnswersFromPrompt(questionText: string): {
  ok: true;
  retainedPrompt: string;
  answers: { heading: string; body: string }[];
  capCount: number | null;
} | { ok: false; reason: "none" | "ambiguous" } {
  const cleaned = questionText.replace(/\r\n/g, "\n").trim();
  if (!cleaned) return { ok: false, reason: "none" };

  const lines = cleaned.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length < 4) return { ok: false, reason: "none" };

  // Stem must be the first interrogative / command line.
  const stemIdx = lines.findIndex(
    (line) =>
      INTERROGATIVE_OR_COMMAND.test(line) ||
      /\bdiscuss\b|\bexplain\b|\bstate\b|\blist\b/i.test(line),
  );
  if (stemIdx < 0) return { ok: false, reason: "none" };
  const stem = lines[stemIdx].replace(/\s+/g, " ").trim();
  if (stem.length < 20) return { ok: false, reason: "ambiguous" };

  // Find where answer blocks begin (inline Heading: body, or standalone heading + next body).
  let firstAnswerIdx = -1;
  for (let i = stemIdx + 1; i < lines.length; i += 1) {
    const line = lines[i].replace(/^\d+[.)]\s+/, "");
    if (EMBEDDED_ANSWER_INLINE_RE.test(line)) {
      firstAnswerIdx = i;
      break;
    }
    if (isStandaloneAnswerHeading(line) && i + 1 < lines.length) {
      const next = lines[i + 1].replace(/^\d+[.)]\s+/, "");
      // Next line must be an explanation, not another short heading / overview title.
      if (
        next.length >= 40 &&
        !isStandaloneAnswerHeading(next) &&
        !EMBEDDED_ANSWER_INLINE_RE.test(next) &&
        !looksLikeOverviewTitle(line, stem)
      ) {
        firstAnswerIdx = i;
        break;
      }
    }
  }
  if (firstAnswerIdx < 0) return { ok: false, reason: "none" };

  // Keep only the stem as the student prompt; drop overview titles between stem and answers.
  const between = lines.slice(stemIdx + 1, firstAnswerIdx);
  for (const line of between) {
    if (!looksLikeOverviewTitle(line, stem) && line.length > 40 && !isStandaloneAnswerHeading(line)) {
      // Unexpected prose between stem and answers — likely a passage; do not auto-strip.
      return { ok: false, reason: "ambiguous" };
    }
  }
  const retainedPrompt = stem;

  const answers: { heading: string; body: string }[] = [];
  let current: { heading: string; body: string } | null = null;
  for (let i = firstAnswerIdx; i < lines.length; i += 1) {
    const line = lines[i].replace(/^\d+[.)]\s+/, "");
    const inline = EMBEDDED_ANSWER_INLINE_RE.exec(line);
    if (inline) {
      if (current) answers.push(current);
      current = { heading: cleanMarkdownHeadingForGuide(inline[1]), body: inline[2].trim() };
      continue;
    }
    if (isStandaloneAnswerHeading(line)) {
      if (current) answers.push(current);
      current = { heading: cleanMarkdownHeadingForGuide(line), body: "" };
      continue;
    }
    if (current) {
      current.body = `${current.body} ${line}`.trim();
    } else {
      return { ok: false, reason: "ambiguous" };
    }
  }
  if (current) answers.push(current);

  if (answers.length < 3) return { ok: false, reason: "none" };
  if (answers.some((a) => a.body.length < 20)) return { ok: false, reason: "ambiguous" };

  // Case-study safeguard: narrative paragraphs without short topic headings stay for review.
  const headingWords = answers.map((a) => a.heading.split(/\s+/).length);
  if (headingWords.every((n) => n >= 12)) return { ok: false, reason: "ambiguous" };
  if (headingWords.some((n) => n > 8)) return { ok: false, reason: "ambiguous" };

  return {
    ok: true,
    retainedPrompt,
    answers,
    capCount: extractRequestedItemCap(retainedPrompt),
  };
}

/**
 * Split a combined answer that contains explicit labels matching sibling prompts
 * (e.g. "Political Independence: … Economic Independence: …") into per-part excerpts.
 */
export function splitLabelledDefinitionsAcrossSiblingParts(
  sourceText: string,
  siblings: readonly { key: string; prompt: string; marks: number | null }[],
):
  | { ok: true; assignments: { partKey: string; excerpt: string; marks: number | null }[] }
  | { ok: false; reason: "ambiguous" | "no_labels" | "too_few_siblings" } {
  const source = sourceText.replace(/\s+/g, " ").trim();
  if (!source || siblings.length < 2) return { ok: false, reason: "too_few_siblings" };

  const labelInfos = siblings.map((sib) => {
    const label = promptLabelCandidate(sib.prompt);
    return { ...sib, label };
  });
  if (labelInfos.some((info) => info.label.length < 4)) {
    return { ok: false, reason: "no_labels" };
  }

  const hits: { partKey: string; marks: number | null; label: string; index: number }[] = [];
  for (const info of labelInfos) {
    const escaped = info.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`\\b${escaped}\\s*:`, "i");
    const m = re.exec(source);
    if (!m || m.index == null) return { ok: false, reason: "no_labels" };
    hits.push({ partKey: info.key, marks: info.marks, label: info.label, index: m.index });
  }

  const sorted = hits.slice().sort((a, b) => a.index - b.index);
  // Ambiguous if two labels resolve to the same index or order is not unique.
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i].index <= sorted[i - 1].index) return { ok: false, reason: "ambiguous" };
  }
  if (sorted.length !== siblings.length) return { ok: false, reason: "ambiguous" };

  const assignments = sorted.map((hit, idx) => {
    const end = idx + 1 < sorted.length ? sorted[idx + 1].index : source.length;
    const excerpt = source.slice(hit.index, end).replace(/^(?:while|and|but)\s+/i, "").trim();
    return { partKey: hit.partKey, excerpt, marks: hit.marks };
  });

  if (assignments.some((a) => a.excerpt.length < 12 || !a.excerpt.includes(":"))) {
    return { ok: false, reason: "ambiguous" };
  }
  return { ok: true, assignments };
}

function isParentPart(parts: readonly SavedTheoryPartForRepair[], part: SavedTheoryPartForRepair): boolean {
  const keyLower = part.key.toLowerCase();
  return parts.some(
    (other) => other.key !== part.key && other.key.toLowerCase().startsWith(`${keyLower}.`),
  );
}

function survivingLeaves(
  parts: readonly SavedTheoryPartForRepair[],
  removed: Set<string>,
): SavedTheoryPartForRepair[] {
  return parts.filter((part) => {
    const keyLower = part.key.toLowerCase();
    if (removed.has(keyLower)) return false;
    // After a collapse, treat removed children as gone so the parent becomes a leaf.
    const stillHasChildren = parts.some(
      (other) =>
        !removed.has(other.key.toLowerCase()) &&
        other.key !== part.key &&
        other.key.toLowerCase().startsWith(`${keyLower}.`),
    );
    if (stillHasChildren) return false;
    return true;
  });
}

function evidenceForPart(
  part: SavedTheoryPartForRepair,
  topicText: string,
  modelAnswer: string,
  points: readonly { text: string; marks: number; partKey?: string }[],
): string | null {
  const keyLower = part.key.toLowerCase();
  const label = formatPartLabel(part.key).toLowerCase();

  const fromAnswer = (part.answer ?? "").trim();
  if (fromAnswer && !isMismatchedSubjectText(topicText, fromAnswer)) return fromAnswer;

  for (const pt of points) {
    const pk = (pt.partKey ?? inferPartKeyFromPointText(pt.text) ?? "").toLowerCase();
    if (pk === keyLower && !isMismatchedSubjectText(topicText, pt.text)) return pt.text;
    if (pt.text.trim().toLowerCase().startsWith(label) && !isMismatchedSubjectText(topicText, pt.text)) {
      return pt.text;
    }
  }

  // Structured model-answer segment "(a)(i) …"
  const re = new RegExp(
    `\\(${part.key.split(".").join("\\)\\(")}\\)\\s*([\\s\\S]*?)(?=\\([a-h]\\)|$)`,
    "i",
  );
  const m = re.exec(modelAnswer);
  if (m?.[1] && !isMismatchedSubjectText(topicText, m[1])) return m[1].trim();

  return null;
}

export function mapRepairErrorToFailure(message: string | null | undefined): {
  reason: TheoryGuideRepairFailureReason;
  nextAction: string;
} {
  const text = String(message ?? "");
  if (/PGRST202|Could not find the function|function .*admin_collapse_theory_answer_subparts.* does not exist|admin_apply_theory_part_answer_splits/i.test(text)) {
    return {
      reason: "rpc_missing",
      nextAction: "Deploy the theory guide repair migrations to this database, then retry.",
    };
  }
  if (/REPAIR_PARTS_IN_USE_BY_ATTEMPT/i.test(text)) {
    return {
      reason: "parts_in_use_by_attempt",
      nextAction: "This question already has student attempts — repair is blocked to preserve history.",
    };
  }
  if (/REPAIR_INVALID_REMOVAL_KEYS/i.test(text)) {
    return {
      reason: "invalid_removal",
      nextAction: "Review the proposed subpart collapse; only direct leaf children of the parent can be removed.",
    };
  }
  if (/REPAIR_GUIDE_REQUIRED|REPAIR_GUIDE_INVALID|incomplete/i.test(text)) {
    return {
      reason: "incomplete_guide",
      nextAction: "Provide a complete topic-aligned model answer and marking points for every required part.",
    };
  }
  if (/wrong_subject|mismatch|REPAIR_MISMATCHED_SOURCE/i.test(text)) {
    return {
      reason: "mismatched_source",
      nextAction: "Upload the correct subject solution DOCX for this paper.",
    };
  }
  if (/42501|ADMIN_PERMISSION|permission/i.test(text)) {
    return { reason: "permission", nextAction: "Sign in with a content.edit admin account and retry." };
  }
  if (/conflict|P0001|CONFLICT/i.test(text)) {
    return { reason: "conflict", nextAction: "Reload the paper review and apply again." };
  }
  return {
    reason: "unknown",
    nextAction: "Reload, confirm the proposal still looks right, then retry. Original data was left unchanged.",
  };
}

/**
 * Inspects a saved theory question and proposes deterministic, idempotent
 * repairs without inventing answers or silently overwriting approved guides.
 */
export function planTheoryGuideRepair(
  q: SavedTheoryQuestionForRepair,
): TheoryGuideRepairProposal | null {
  const issues: TheoryGuideRepairIssueCode[] = [];
  const allPromptText = [q.questionText, ...q.parts.map((p) => p.prompt)].filter(Boolean).join(" ");
  const questionStems = distinctiveStems(allPromptText);

  const childrenByParent = new Map<string, SavedTheoryPartForRepair[]>();
  for (const p of q.parts) {
    const segs = p.key.split(".");
    if (segs.length >= 2) {
      const parentKey = segs.slice(0, -1).join(".");
      const list = childrenByParent.get(parentKey) ?? [];
      list.push(p);
      childrenByParent.set(parentKey, list);
    }
  }

  let collapseSubparts: TheoryGuideRepairProposal["collapseSubparts"] | undefined;
  let splitLabelledDefinitions: TheoryGuideRepairProposal["splitLabelledDefinitions"] | undefined;
  let embeddedAnswersInPrompt: TheoryGuideRepairProposal["embeddedAnswersInPrompt"] | undefined;
  let proposedQuestionText: string | null = null;
  let proposedPoints: TheoryGuideRepairProposal["proposedPoints"] = q.points.map((pt) => {
    const partKey = pt.partKey ?? inferPartKeyFromPointText(pt.text);
    return { text: pt.text, marks: pt.marks, ...(partKey ? { partKey } : {}) };
  });
  let proposedModelAnswer: string | null = q.modelAnswer.trim() || null;

  // Wrong-subject detection against the SAVED model answer (before recovery).
  const answerStems = distinctiveStems(q.modelAnswer);
  const sharedStems = sharedStemCount(questionStems, answerStems);
  const hasWrongSubjectAnswer =
    q.modelAnswer.trim().length >= 60 &&
    questionStems.size >= 3 &&
    answerStems.size >= 4 &&
    sharedStems === 0;
  if (hasWrongSubjectAnswer) {
    issues.push("wrong_subject_model_answer");
    // Never reuse mismatched text in proposals or mark calculations.
    proposedModelAnswer = null;
    proposedPoints = proposedPoints.filter((pt) => !isMismatchedSubjectText(allPromptText, pt.text));
  }

  // 1. Collapse numbered acceptable answers mistakenly stored as student subparts
  for (const [parentKey, children] of childrenByParent.entries()) {
    if (children.length < 2) continue;
    const answerChildren = children.filter((c) => looksLikeMistakenAnswerSubpart(c.prompt));
    if (answerChildren.length !== children.length) continue;
    // Only collapse when the child prompts themselves align with the question topic.
    const topicAlignedChildren = children.filter((c) => textAlignsWithTopic(allPromptText, c.prompt));
    if (topicAlignedChildren.length !== children.length) continue;

    const parentPart = q.parts.find((p) => p.key === parentKey);
    const parentPrompt =
      parentPart && parentPart.prompt.trim().length > 10
        ? parentPart.prompt.trim()
        : q.questionText.trim();
    const capCount = extractRequestedItemCap(parentPrompt);
    issues.push("numbered_answers_as_subparts");
    collapseSubparts = {
      parentKey,
      parentPrompt,
      removedSubpartKeys: children.map((c) => c.key),
      capCount,
    };
    const cleanedAnswers = children.map((c) => cleanMarkdownHeadingForGuide(c.prompt));
    const perMark = 2;
    const cappedMax = capCount ? capCount * perMark : cleanedAnswers.length * perMark;
    const capPrefix = capCount
      ? `(${parentKey}) Any ${capCount} distinct justified reasons (capped at ${cappedMax} marks): `
      : `(${parentKey}) `;
    const removedSet = new Set(children.map((c) => c.key.toLowerCase()));
    const keptPoints = proposedPoints.filter((pt) => {
      const key = (pt.partKey ?? "").toLowerCase();
      if (key && removedSet.has(key)) return false;
      const inferred = inferPartKeyFromPointText(pt.text)?.toLowerCase();
      if (inferred && removedSet.has(inferred)) return false;
      return !isMismatchedSubjectText(allPromptText, pt.text);
    });
    const existingConsolidated = keptPoints.some(
      (pt) =>
        (pt.partKey ?? "").toLowerCase() === parentKey.toLowerCase() ||
        pt.text.toLowerCase().startsWith(`(${parentKey.toLowerCase()})`),
    );
    if (!existingConsolidated) {
      keptPoints.push({
        text: `${capPrefix}${cleanedAnswers.join("; ")}`,
        marks: cappedMax,
        partKey: parentKey,
      });
    }
    proposedPoints = keptPoints;
    const partAnswerBlock = `(${parentKey})\n${cleanedAnswers.map((a, idx) => `${idx + 1}. ${a}`).join("\n")}`;
    // Recover model answer from trustworthy Social Studies excerpts only — never append onto chemistry.
    proposedModelAnswer = partAnswerBlock;
    break;
  }

  // 2. Split combined labelled definitions across genuine sibling parts (Q7-style).
  if (!collapseSubparts) {
    for (const [parentKey, children] of childrenByParent.entries()) {
      if (children.length < 2) continue;
      if (children.some((c) => looksLikeMistakenAnswerSubpart(c.prompt))) continue;

      const sourceCandidates = [
        ...children.map((c) => (c.answer ?? "").trim()).filter(Boolean),
        q.modelAnswer.trim(),
        ...proposedPoints.map((pt) => pt.text),
      ].filter(Boolean);
      // Prefer the longest candidate that mentions more than one sibling label.
      let bestSource = "";
      for (const candidate of sourceCandidates) {
        const labelsFound = children.filter((c) => {
          const label = promptLabelCandidate(c.prompt);
          return label.length >= 4 && new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i").test(candidate);
        }).length;
        if (labelsFound >= 2 && candidate.length > bestSource.length) bestSource = candidate;
      }
      if (!bestSource) continue;

      const split = splitLabelledDefinitionsAcrossSiblingParts(
        bestSource,
        children.map((c) => ({ key: c.key, prompt: c.prompt, marks: c.marks })),
      );
      if (!split.ok) {
        if (split.reason === "ambiguous") {
          issues.push("ambiguous_labelled_definitions");
        }
        continue;
      }

      // Already correctly split? Skip if each sibling already has its own matching excerpt.
      const alreadySplit = children.every((c) => {
        const ans = (c.answer ?? "").trim();
        if (!ans) return false;
        const label = promptLabelCandidate(c.prompt);
        return label.length >= 4 && new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*:`, "i").test(ans);
      });
      if (alreadySplit) continue;

      issues.push("combined_labelled_definitions");
      splitLabelledDefinitions = { parentKey, assignments: split.assignments };
      proposedModelAnswer = split.assignments
        .map((a) => `${formatPartLabel(a.partKey)} ${a.excerpt}`)
        .join("\n\n");
      // Scoped write set must match migration 131: only destinations in the split preview.
      proposedPoints = split.assignments.map((assignment) => {
        const marks =
          assignment.marks != null && assignment.marks > 0 ? assignment.marks : 2;
        return {
          text: `${formatPartLabel(assignment.partKey)} ${assignment.excerpt}`.slice(0, 280),
          marks,
          partKey: assignment.partKey,
        };
      });
      break;
    }
  }

  // 3. Answers embedded in the student prompt (Q8-style).
  if (!collapseSubparts && !splitLabelledDefinitions) {
    const embedded = extractEmbeddedAnswersFromPrompt(q.questionText);
    if (embedded.ok) {
      const alreadyClean =
        q.questionText.replace(/\s+/g, " ").trim() === embedded.retainedPrompt &&
        q.points.length > 0 &&
        !isMismatchedSubjectText(embedded.retainedPrompt, q.modelAnswer || q.points.map((p) => p.text).join(" "));
      if (!alreadyClean) {
        issues.push("answers_embedded_in_prompt");
        embeddedAnswersInPrompt = {
          retainedPrompt: embedded.retainedPrompt,
          answers: embedded.answers,
          capCount: embedded.capCount,
        };
        proposedQuestionText = embedded.retainedPrompt;
        const perMark = 2;
        const cappedMax = embedded.capCount
          ? embedded.capCount * perMark
          : embedded.answers.length * perMark;
        const capPrefix = embedded.capCount
          ? `Any ${embedded.capCount} distinct explained ways (capped at ${cappedMax} marks): `
          : "";
        proposedModelAnswer = embedded.answers
          .map((a, idx) => `${idx + 1}. ${a.heading}: ${a.body}`)
          .join("\n");
        proposedPoints = [
          {
            text: `${capPrefix}${embedded.answers.map((a) => `${a.heading}: ${a.body}`).join("; ")}`.slice(0, 280),
            marks: cappedMax,
            partKey: q.parts.find((p) => !isParentPart(q.parts, p))?.key ?? "a",
          },
        ];
        // Prefer a root/single leaf part key when parts exist.
        const leavesNow = survivingLeaves(q.parts, new Set());
        if (leavesNow.length === 1) {
          proposedPoints[0].partKey = leavesNow[0].key;
          if (leavesNow[0].marks != null && leavesNow[0].marks > 0) {
            // Keep official part marks when present; still list all acceptable ways.
            proposedPoints[0].marks = leavesNow[0].marks;
          }
        } else if (leavesNow.length === 0) {
          delete proposedPoints[0].partKey;
        }
      }
    } else if (embedded.reason === "ambiguous") {
      issues.push("ambiguous_embedded_answers");
    }
  }

  // 4. Heading-only marking points
  const nonHeadingPoints = proposedPoints.filter((pt) => !isHeadingOnlyPointText(pt.text, allPromptText));
  if (nonHeadingPoints.length < proposedPoints.length) {
    issues.push("heading_only_marking_points");
    proposedPoints = nonHeadingPoints;
  }

  // Drop any remaining strong subject-mismatched points from mark calculations.
  proposedPoints = proposedPoints.filter((pt) => !isMismatchedSubjectText(allPromptText, pt.text));

  if (issues.length === 0) return null;

  const removedLower = new Set((collapseSubparts?.removedSubpartKeys ?? []).map((k) => k.toLowerCase()));
  const leaves = survivingLeaves(q.parts, removedLower);

  // Evidence check — scoped splits only require the destinations being written.
  const incompletePartKeys: string[] = [];
  const topicModel = proposedModelAnswer ?? "";
  const leavesNeedingEvidence = splitLabelledDefinitions
    ? leaves.filter((leaf) =>
        splitLabelledDefinitions!.assignments.some((a) => a.partKey.toLowerCase() === leaf.key.toLowerCase()),
      )
    : embeddedAnswersInPrompt
      ? []
      : leaves;

  for (const leaf of leavesNeedingEvidence) {
    const evidence =
      evidenceForPart(leaf, allPromptText, topicModel, proposedPoints) ??
      evidenceForPart(leaf, allPromptText, q.modelAnswer, q.points);
    if (collapseSubparts && leaf.key.toLowerCase() === collapseSubparts.parentKey.toLowerCase()) {
      continue;
    }
    if (splitLabelledDefinitions?.assignments.some((a) => a.partKey.toLowerCase() === leaf.key.toLowerCase())) {
      continue;
    }
    if (!evidence || isMismatchedSubjectText(allPromptText, evidence)) {
      incompletePartKeys.push(leaf.key);
    }
  }

  if (incompletePartKeys.length > 0) {
    issues.push("incomplete_part_evidence");
    if (hasWrongSubjectAnswer) issues.push("missing_reliable_source");
  }

  // Ensure proposed points include topic-aligned evidence for complete leaves (whole-guide collapse).
  if (collapseSubparts && incompletePartKeys.length === 0) {
    for (const leaf of leaves) {
      if (leaf.key.toLowerCase() === collapseSubparts.parentKey.toLowerCase()) continue;
      const already = proposedPoints.some(
        (pt) => (pt.partKey ?? "").toLowerCase() === leaf.key.toLowerCase(),
      );
      if (already) continue;
      const evidence = evidenceForPart(leaf, allPromptText, topicModel, proposedPoints)
        ?? evidenceForPart(leaf, allPromptText, q.modelAnswer, q.points);
      if (!evidence) continue;
      const marks = leaf.marks != null && leaf.marks > 0 ? leaf.marks : 2;
      proposedPoints.push({
        text: evidence.startsWith("(") ? evidence : `${formatPartLabel(leaf.key)} ${evidence}`,
        marks,
        partKey: leaf.key,
      });
      if (proposedModelAnswer && !proposedModelAnswer.toLowerCase().includes(formatPartLabel(leaf.key).toLowerCase())) {
        proposedModelAnswer = `${formatPartLabel(leaf.key)} ${evidence}\n\n${proposedModelAnswer}`;
      }
    }
  }

  const requiresCorrectDocx =
    incompletePartKeys.length > 0 || issues.includes("ambiguous_embedded_answers");
  const canApply =
    !requiresCorrectDocx &&
    Boolean(proposedModelAnswer?.trim()) &&
    proposedPoints.length > 0 &&
    (Boolean(embeddedAnswersInPrompt) ||
      proposedPoints.every((pt) => Boolean(pt.partKey) && Number(pt.marks) > 0)) &&
    (Boolean(collapseSubparts) ||
      Boolean(splitLabelledDefinitions) ||
      Boolean(embeddedAnswersInPrompt) ||
      issues.includes("heading_only_marking_points"));

  const status: TheoryGuideRepairProposal["status"] = canApply ? "clear_match" : "exception";

  // Whole-question total from saved part marks (untouched siblings included), not only write-set points.
  let proposedStudentMaximum: number | null = null;
  if (status === "clear_match") {
    let total = 0;
    const writeKeys = new Set(proposedPoints.map((pt) => (pt.partKey ?? "").toLowerCase()).filter(Boolean));
    for (const leaf of survivingLeaves(q.parts, removedLower)) {
      if (leaf.marks != null && leaf.marks > 0) {
        total += Number(leaf.marks);
        continue;
      }
      const pts = proposedPoints.filter((pt) => (pt.partKey ?? "").toLowerCase() === leaf.key.toLowerCase());
      if (pts.length) total += pts.reduce((s, pt) => s + Number(pt.marks || 0), 0);
    }
    if (total <= 0) {
      total = proposedPoints.reduce((sum, pt) => sum + (Number(pt.marks) || 0), 0);
    } else if (embeddedAnswersInPrompt && writeKeys.size === 0) {
      total = proposedPoints.reduce((sum, pt) => sum + (Number(pt.marks) || 0), 0);
    }
    proposedStudentMaximum = total > 0 ? Number(total.toFixed(2)) : null;
  }

  const summaryParts: string[] = [];
  if (collapseSubparts) {
    summaryParts.push(
      `Collapse ${collapseSubparts.removedSubpartKeys.length} numbered answers into (${collapseSubparts.parentKey}) marking guide${
        collapseSubparts.capCount ? ` (capped at ${collapseSubparts.capCount} distinct justified reasons)` : ""
      }`,
    );
  }
  if (splitLabelledDefinitions) {
    summaryParts.push(
      `Split labelled definitions across ${splitLabelledDefinitions.assignments.map((a) => formatPartLabel(a.partKey)).join(" and ")}`,
    );
  }
  if (embeddedAnswersInPrompt) {
    summaryParts.push(
      `Move ${embeddedAnswersInPrompt.answers.length} explanations from the question into the marking guide${
        embeddedAnswersInPrompt.capCount
          ? ` (credit capped at ${embeddedAnswersInPrompt.capCount} distinct explained ways)`
          : ""
      }`,
    );
  }
  if (issues.includes("heading_only_marking_points")) {
    summaryParts.push("Remove heading-only marking points that should not earn marks");
  }
  if (hasWrongSubjectAnswer) {
    summaryParts.push("Saved model answer does not match this question's topic — mismatched text excluded");
  }
  if (issues.includes("ambiguous_embedded_answers")) {
    summaryParts.push("Possible answers inside the prompt — review before changing the student question");
  }
  if (incompletePartKeys.length > 0) {
    summaryParts.push(
      `Missing reliable evidence for ${incompletePartKeys.map((k) => formatPartLabel(k)).join(", ")} — upload the correct solution`,
    );
  }

  return {
    questionId: q.questionId,
    paperId: q.paperId,
    paperTitle: q.paperTitle,
    questionLabel: q.questionLabel,
    isApproved: q.isApproved,
    status,
    issues: Array.from(new Set(issues)),
    summary: summaryParts.join("; "),
    requiresCorrectDocx: status === "exception" && (requiresCorrectDocx || incompletePartKeys.length > 0),
    sourceExcerpt: (q.modelAnswer || q.questionText).replace(/\s+/g, " ").trim().slice(0, 220),
    proposedModelAnswer: status === "clear_match" ? proposedModelAnswer : null,
    proposedQuestionText: status === "clear_match" ? proposedQuestionText : null,
    proposedPoints: status === "clear_match" ? proposedPoints : [],
    proposedStudentMaximum: status === "clear_match" ? proposedStudentMaximum : null,
    incompletePartKeys,
    collapseSubparts,
    splitLabelledDefinitions: status === "clear_match" ? splitLabelledDefinitions : splitLabelledDefinitions,
    embeddedAnswersInPrompt: status === "clear_match" ? embeddedAnswersInPrompt : embeddedAnswersInPrompt,
  };
}

export function planPaperTheoryGuideRepairs(
  questions: readonly SavedTheoryQuestionForRepair[],
): TheoryGuideRepairProposal[] {
  const proposals: TheoryGuideRepairProposal[] = [];
  for (const q of questions) {
    const proposal = planTheoryGuideRepair(q);
    if (proposal) proposals.push(proposal);
  }
  return proposals;
}

/** Server-side gate before apply/approve — rejects mismatched or incomplete proposals. */
export function assertRepairProposalSafeToApply(
  proposal: TheoryGuideRepairProposal,
): { ok: true } | { ok: false; code: string; message: string } {
  if (proposal.status !== "clear_match") {
    return { ok: false, code: "REPAIR_MISMATCHED_SOURCE", message: "Proposal is not a clear match." };
  }
  if (proposal.incompletePartKeys.length > 0) {
    return {
      ok: false,
      code: "REPAIR_GUIDE_INVALID",
      message: `Incomplete evidence for ${proposal.incompletePartKeys.join(", ")}`,
    };
  }
  if (!proposal.proposedModelAnswer?.trim() || proposal.proposedPoints.length === 0) {
    return { ok: false, code: "REPAIR_GUIDE_INVALID", message: "Replacement guide is incomplete." };
  }
  if (proposal.proposedPoints.some((pt) => !(Number(pt.marks) > 0))) {
    return { ok: false, code: "REPAIR_GUIDE_INVALID", message: "Every marking point needs positive marks." };
  }
  if (proposal.splitLabelledDefinitions) {
    const answerKeys = proposal.splitLabelledDefinitions.assignments
      .map((a) => a.partKey.replace(/\./g, "/").toLowerCase())
      .sort();
    const pointKeys = Array.from(
      new Set(
        proposal.proposedPoints
          .map((pt) => String(pt.partKey ?? "").replace(/\./g, "/").toLowerCase())
          .filter(Boolean),
      ),
    ).sort();
    if (answerKeys.length < 2 || pointKeys.join("|") !== answerKeys.join("|")) {
      return {
        ok: false,
        code: "REPAIR_GUIDE_INVALID",
        message: "Split marking points must target exactly the same sibling destinations as the preview answers.",
      };
    }
  } else if (!proposal.embeddedAnswersInPrompt) {
    if (proposal.proposedPoints.some((pt) => !pt.partKey)) {
      return {
        ok: false,
        code: "REPAIR_GUIDE_INVALID",
        message: "Every marking point needs a destination part key and positive marks.",
      };
    }
  }
  if (proposal.embeddedAnswersInPrompt && !proposal.proposedQuestionText?.trim()) {
    return { ok: false, code: "REPAIR_GUIDE_INVALID", message: "Embedded-answer repair needs a cleaned student prompt." };
  }
  return { ok: true };
}
