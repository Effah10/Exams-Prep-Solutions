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
};

export type SavedTheoryQuestionForRepair = {
  questionId: string;
  paperId: string;
  paperTitle: string;
  questionLabel: string; // e.g. "Q4"
  questionText: string;
  modelAnswer: string;
  points: { text: string; marks: number }[];
  parts: SavedTheoryPartForRepair[];
  isApproved: boolean;
  updatedAt: string;
};

export type TheoryGuideRepairIssueCode =
  | "numbered_answers_as_subparts"
  | "heading_only_marking_points"
  | "wrong_subject_model_answer"
  | "missing_reliable_source"
  | "totals_mismatch";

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
  /** Each point must name its destination part when applied via collapse RPC. */
  proposedPoints: { text: string; marks: number; partKey?: string }[];
  proposedStudentMaximum: number | null;
  /** Subpart keys to collapse into their parent prompt (e.g. b.i..b.v -> b). */
  collapseSubparts?: {
    parentKey: string;
    parentPrompt: string;
    removedSubpartKeys: string[];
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

function distinctiveStems(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length < 4 || STOP_WORDS.has(raw)) continue;
    const st = stemToken(raw);
    if (st.length >= 4 && !STOP_WORDS.has(st)) out.add(st);
  }
  return out;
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
  // Bold/italic markdown heading followed by colon and prose explanation (e.g. `**Discovery...:** The individual...`)
  if (/^\*{1,3}[^*]{3,140}:?\*{1,3}\s*[:—–-]\s*\S|^\*{1,3}[^*]{3,140}:\*{1,3}\s+\S/.test(trimmed)) {
    return true;
  }
  // Long prose sentence with lead-in colon (`Heading: explanation...`)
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

/**
 * Inspects a saved theory question and proposes deterministic, idempotent
 * repairs without inventing answers or silently overwriting approved guides.
 */
export function planTheoryGuideRepair(
  q: SavedTheoryQuestionForRepair,
): TheoryGuideRepairProposal | null {
  const issues: TheoryGuideRepairIssueCode[] = [];
  const allPromptText = [q.questionText, ...q.parts.map((p) => p.prompt)].filter(Boolean).join(" ");

  // 1. Check for numbered acceptable answers mistakenly stored as student subparts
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
  let proposedPoints: TheoryGuideRepairProposal["proposedPoints"] = q.points.map((pt) => {
    const m = /^\(([a-h])\)(?:\((i{1,3}|iv|v|vi{0,3})\))?/i.exec(pt.text.trim());
    const partKey = m
      ? m[2]
        ? `${m[1].toLowerCase()}.${m[2].toLowerCase()}`
        : m[1].toLowerCase()
      : undefined;
    return { text: pt.text, marks: pt.marks, ...(partKey ? { partKey } : {}) };
  });
  let proposedModelAnswer: string | null = q.modelAnswer.trim() || null;

  for (const [parentKey, children] of childrenByParent.entries()) {
    if (children.length < 2) continue;
    const answerChildren = children.filter((c) => looksLikeMistakenAnswerSubpart(c.prompt));
    if (answerChildren.length === children.length) {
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
      // Replace any existing points for those bogus subparts with the consolidated guide
      const removedSet = new Set(children.map((c) => c.key.toLowerCase()));
      const keptPoints = proposedPoints.filter((pt) => {
        const key = (pt.partKey ?? "").toLowerCase();
        if (key && removedSet.has(key)) return false;
        const m = /^\(([a-h])\)\((i{1,3}|iv|v|vi{0,3})\)/i.exec(pt.text.trim());
        if (!m) return true;
        return !removedSet.has(`${m[1].toLowerCase()}.${m[2].toLowerCase()}`);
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
      if (!proposedModelAnswer || !proposedModelAnswer.includes(cleanedAnswers[0].slice(0, 30))) {
        proposedModelAnswer = proposedModelAnswer
          ? `${proposedModelAnswer}\n\n${partAnswerBlock}`
          : partAnswerBlock;
      }
      break;
    }
  }

  // 2. Check for wrong-subject / mismatched model answer
  const questionStems = distinctiveStems(allPromptText);
  const answerStems = distinctiveStems(q.modelAnswer);
  let sharedStems = 0;
  for (const st of questionStems) {
    if (answerStems.has(st)) sharedStems += 1;
  }
  const hasWrongSubjectAnswer =
    q.modelAnswer.trim().length >= 60 &&
    questionStems.size >= 3 &&
    answerStems.size >= 4 &&
    sharedStems === 0;

  if (hasWrongSubjectAnswer) {
    issues.push("wrong_subject_model_answer");
  }

  // 3. Check for heading-only marking points
  const nonHeadingPoints = proposedPoints.filter((pt) => !isHeadingOnlyPointText(pt.text, allPromptText));
  if (nonHeadingPoints.length < proposedPoints.length) {
    issues.push("heading_only_marking_points");
    proposedPoints = nonHeadingPoints;
  }

  // 4. If no issues found, already clean (idempotent!)
  if (issues.length === 0) return null;

  const requiresCorrectDocx = hasWrongSubjectAnswer && !collapseSubparts;
  const status: TheoryGuideRepairProposal["status"] = requiresCorrectDocx ? "exception" : "clear_match";
  const pointsSum = proposedPoints.reduce((sum, pt) => sum + (Number(pt.marks) || 0), 0);
  // Ensure whole-question student maximum includes valid marks from non-collapsed leaf parts
  // (e.g. part (a)(i) + (a)(ii)) that don't yet have marking points in `proposedPoints`.
  const removedLower = new Set((collapseSubparts?.removedSubpartKeys ?? []).map((k) => k.toLowerCase()));
  const collapsedParentLower = collapseSubparts?.parentKey.toLowerCase() ?? null;
  let unrepresentedPartMarks = 0;
  for (const part of q.parts) {
    const keyLower = part.key.toLowerCase();
    if (removedLower.has(keyLower) || keyLower === collapsedParentLower) continue;
    const isParent = q.parts.some(
      (other) => other.key !== part.key && other.key.toLowerCase().startsWith(`${keyLower}.`),
    );
    if (isParent || !part.marks || part.marks <= 0) continue;
    const labelPrefix = `(${part.key.split(".").join(")(")})`.toLowerCase();
    const alreadyInPoints = proposedPoints.some((pt) => pt.text.trim().toLowerCase().startsWith(labelPrefix));
    if (!alreadyInPoints) unrepresentedPartMarks += Number(part.marks);
  }
  const proposedStudentMaximum =
    pointsSum + unrepresentedPartMarks > 0
      ? Number((pointsSum + unrepresentedPartMarks).toFixed(2))
      : null;

  const summaryParts: string[] = [];
  if (collapseSubparts) {
    summaryParts.push(
      `Collapse ${collapseSubparts.removedSubpartKeys.length} numbered answers into (${collapseSubparts.parentKey}) marking guide${
        collapseSubparts.capCount ? ` (capped at ${collapseSubparts.capCount} distinct justified reasons)` : ""
      }`,
    );
  }
  if (issues.includes("heading_only_marking_points")) {
    summaryParts.push("Remove heading-only marking points that should not earn marks");
  }
  if (hasWrongSubjectAnswer) {
    summaryParts.push("Saved model answer does not match this question's topic — upload the correct DOCX");
  }

  return {
    questionId: q.questionId,
    paperId: q.paperId,
    paperTitle: q.paperTitle,
    questionLabel: q.questionLabel,
    isApproved: q.isApproved,
    status,
    issues,
    summary: summaryParts.join("; "),
    requiresCorrectDocx,
    sourceExcerpt: (q.modelAnswer || q.questionText).replace(/\s+/g, " ").trim().slice(0, 220),
    proposedModelAnswer: requiresCorrectDocx ? null : proposedModelAnswer,
    proposedPoints: requiresCorrectDocx ? [] : proposedPoints,
    proposedStudentMaximum: requiresCorrectDocx ? null : proposedStudentMaximum,
    collapseSubparts,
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
