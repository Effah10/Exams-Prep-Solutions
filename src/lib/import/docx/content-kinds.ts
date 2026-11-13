/** Section titles such as "2025 OBJECTIVE QUESTIONS" or "OBJECTIVE TEST". */
export const OBJECTIVE_SECTION_HEADING =
  /^\s*(?:(?:19|20)\d{2}\s+)?OBJECTIVE(?:\s+(?:TEST|QUESTIONS?))?\s*$/i;

/** Section titles such as "2025 THEORY" or "ESSAY TEST". */
export const THEORY_SECTION_HEADING =
  /^\s*(?:(?:19|20)\d{2}\s+)?(?:THEORY|ESSAY)(?:\s+(?:TEST|QUESTIONS?))?\s*$/i;

export type PaperContentKind = "objective" | "theory" | "mixed";

const THEORY_COMMAND =
  /\b(discuss|differentiate|define|explain|highlight|identify|justify|list|mention|outline|state|suggest|distinguish)\b/i;

/** True when text reads like an essay or theory sub-part prompt, not a short MCQ choice. */
export function looksLikeTheoryPrompt(text: string): boolean {
  const plain = text.replace(/\*+/g, "").replace(/\s+/g, " ").trim();
  if (!THEORY_COMMAND.test(plain)) return false;
  if (plain.length < 28) return false;
  if (/^(which|what|who|where|when|how)\b/i.test(plain)) return false;
  return true;
}

export function paperContentKind(sectionKinds: ReadonlyArray<"objective" | "theory">): PaperContentKind | null {
  const present = new Set(sectionKinds);
  if (present.has("objective") && present.has("theory")) return "mixed";
  if (present.has("theory")) return "theory";
  if (present.has("objective")) return "objective";
  return null;
}
