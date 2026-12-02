/**
 * Section titles such as "2025 OBJECTIVE QUESTIONS", "OBJECTIVE TEST",
 * "PART A: LEXIS AND STRUCTURE", or subject-prefixed lines like "Government 1993 - Objectives Test".
 */
export const OBJECTIVE_SECTION_HEADING =
  /^\s*(?:(?:[\w .,'()/-]+?\s+)?(?:(?:19|20)\d{2}\s*[-–:]?\s*)?OBJECTIVES?(?:\s+(?:TEST|QUESTIONS?))?|(?:PART|SECTION)\s+[A1]\s*[:.\-–—]\s*(?:LEXIS\s+AND\s+STRUCTURE|OBJECTIVES?|MULTIPLE\s+CHOICE))\s*$/i;

/**
 * Section titles such as "2025 THEORY", "ESSAY TEST", "COMPREHENSION & SUMMARY",
 * or subject-prefixed lines like "Government 1993 - Theory".
 */
export const THEORY_SECTION_HEADING =
  /^\s*(?:(?:[\w .,'()/-]+?\s+)?(?:(?:19|20)\d{2}\s*[-–:]?\s*)?(?:THEORY|ESSAY)(?:\s+(?:TEST|QUESTIONS?))?|COMPREHENSION(?:\s*(?:&|AND)\s*SUMMARY)?)\s*$/i;

export type PaperContentKind = "objective" | "theory" | "mixed";

/** Imperative theory verbs must lead the prompt, not appear mid-phrase (e.g. "heads of state"). */
const THEORY_COMMAND_LEAD =
  /^(?:[\(\[]?[a-z0-9ivx]+[\)\].:]\s*)*(?:please\s+)?(?:discuss|differentiate|define|explain|highlight|identify|justify|list|mention|outline|state|suggest|distinguish)\b/i;

/** True when text reads like an essay or theory sub-part prompt, not a short MCQ choice. */
export function looksLikeTheoryPrompt(text: string): boolean {
  const plain = text.replace(/\*+/g, "").replace(/\s+/g, " ").trim();
  if (plain.length < 28) return false;
  if (/^(which|what|who|where|when|how)\b/i.test(plain)) return false;
  return THEORY_COMMAND_LEAD.test(plain);
}

export function paperContentKind(sectionKinds: ReadonlyArray<"objective" | "theory">): PaperContentKind | null {
  const present = new Set(sectionKinds);
  if (present.has("objective") && present.has("theory")) return "mixed";
  if (present.has("theory")) return "theory";
  if (present.has("objective")) return "objective";
  return null;
}
