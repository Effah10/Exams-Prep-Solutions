/** Helpers for staff correction of broken objective option extraction. */

export type WorkingOption = { label: string; text: string };

const OPTION_LETTERS = "ABCDEFGH";

/** Next unused letter in A–H order (keeps existing labels such as D when C is missing). */
export function nextMissingOptionLabel(labels: readonly string[]): string | null {
  const used = new Set(labels.map((label) => label.trim().toUpperCase()).filter(Boolean));
  for (const letter of OPTION_LETTERS) {
    if (!used.has(letter)) return letter;
  }
  return null;
}

/** True when labels are unique non-empty A–H letters with no duplicates. */
export function optionLabelsSequential(labels: readonly string[]): boolean {
  const normalised = labels.map((label) => label.trim().toUpperCase()).filter(Boolean);
  if (normalised.length < 2) return false;
  if (new Set(normalised).size !== normalised.length) return false;
  return normalised.every((label) => OPTION_LETTERS.includes(label));
}

/**
 * Split joined option text when boundaries are clear, e.g.
 * "industrialists.B. explorers.C. traders." → A/B/C parts.
 * Returns null when the pattern is ambiguous (do not invent options).
 */
export function proposeJoinedOptionSplit(
  text: string,
  primaryLabel: string,
): WorkingOption[] | null {
  const source = text.replace(/\s+/g, " ").trim();
  if (!source) return null;
  const primary = primaryLabel.trim().toUpperCase() || "A";
  if (!/^[A-H]$/.test(primary)) return null;

  // Require at least one embedded "B. …" / "C. …" marker after the first chunk.
  const marker = /(?<=\S)\s*([A-H])\.\s+/g;
  const hits: { label: string; index: number; end: number }[] = [];
  let match: RegExpExecArray | null;
  while ((match = marker.exec(source)) !== null) {
    const label = match[1].toUpperCase();
    // Skip a leading "A. " that is the primary label restatement.
    if (hits.length === 0 && match.index === 0 && label === primary) continue;
    hits.push({ label, index: match.index, end: match.index + match[0].length });
  }
  if (hits.length < 1) return null;

  // Labels after primary must be unique and strictly after primary in alphabet.
  const primaryOrd = OPTION_LETTERS.indexOf(primary);
  const seen = new Set<string>([primary]);
  for (const hit of hits) {
    if (seen.has(hit.label)) return null;
    if (OPTION_LETTERS.indexOf(hit.label) <= primaryOrd) return null;
    seen.add(hit.label);
  }

  const parts: WorkingOption[] = [];
  const firstEnd = hits[0].index;
  const firstText = source.slice(0, firstEnd).replace(/[.]\s*$/, "").trim();
  if (!firstText || firstText.length < 2) return null;
  parts.push({ label: primary, text: firstText });

  for (let i = 0; i < hits.length; i += 1) {
    const start = hits[i].end;
    const end = i + 1 < hits.length ? hits[i + 1].index : source.length;
    const chunk = source.slice(start, end).replace(/[.]\s*$/, "").trim();
    if (!chunk || chunk.length < 2) return null;
    parts.push({ label: hits[i].label, text: chunk });
  }

  if (parts.length < 2) return null;
  return parts;
}

/**
 * Peel a leading "C. individuals…" / "C individuals…" line from explanation text.
 * Returns null when the line is not a clear standalone option.
 */
export function proposeExplanationOptionPeel(explanation: string): {
  option: WorkingOption;
  remainingExplanation: string;
} | null {
  const raw = explanation.replace(/^\uFEFF/, "");
  const match = /^\s*([A-H])(?:[.)]|\s+)\s*([^\n]+?)\s*(?:\n+|$)/.exec(raw);
  if (!match) return null;
  const label = match[1].toUpperCase();
  const text = match[2].replace(/[.]\s*$/, "").trim();
  if (!text || text.length < 3) return null;
  // Reject lines that look like full sentences already used as explanation lead-ins.
  if (/\b(occurs|happens|means|refers|includes)\b/i.test(text) && text.length > 80) return null;
  const remaining = raw.slice(match[0].length).replace(/^\s+/, "");
  return { option: { label, text }, remainingExplanation: remaining };
}

/**
 * Peel trailing "A. … B. …" option runs from a question stem when options were
 * absorbed into the stem. Returns null when boundaries are unclear.
 */
export function proposeStemOptionSplit(questionText: string): {
  questionText: string;
  options: WorkingOption[];
} | null {
  const source = questionText.replace(/\s+/g, " ").trim();
  if (!source) return null;
  const first = /\sA\.\s+/.exec(source);
  if (!first || first.index == null) return null;
  const stem = source.slice(0, first.index).trim().replace(/[.]\s*$/, "").trim();
  if (stem.length < 12) return null;
  const remainder = source.slice(first.index).trim();
  const labelled = /^A\.\s+([\s\S]+)$/i.exec(remainder);
  if (!labelled) return null;
  const fromJoined = proposeJoinedOptionSplit(labelled[1], "A");
  if (!fromJoined || fromJoined.length < 2) return null;
  return { questionText: stem, options: fromJoined };
}

/** Option-structure warning codes that staff option edits can clear. */
export const OPTION_STRUCTURE_WARNING_CODES = [
  "too_few_options",
  "unexpected_option_count",
  "option_labels_irregular",
  "explicit_answer_not_an_option",
  "text_between_options",
] as const;

export type OptionStructureWarningCode = (typeof OPTION_STRUCTURE_WARNING_CODES)[number];

export function isOptionStructureWarningCode(code: string): code is OptionStructureWarningCode {
  return (OPTION_STRUCTURE_WARNING_CODES as readonly string[]).includes(code);
}

/**
 * Which option-structure warnings are resolved by the current working options
 * (and optional confirmed correct label). Mirrors server helper intent.
 */
export function resolvedOptionStructureWarnings(input: {
  options: WorkingOption[];
  correctOptionLabel?: string | null;
  expectedOptionCount?: number;
  warningCodes: string[];
}): string[] {
  const options = input.options
    .map((option) => ({ label: option.label.trim().toUpperCase(), text: option.text.trim() }))
    .filter((option) => option.label);
  const labels = options.map((option) => option.label);
  const unique = new Set(labels).size === labels.length;
  const expected = input.expectedOptionCount ?? 4;
  const selected = (input.correctOptionLabel ?? "").trim().toUpperCase();
  const hasSelected = Boolean(selected) && labels.includes(selected);
  const expectedLabels = [...OPTION_LETTERS.slice(0, labels.length)];
  const sequential =
    unique &&
    labels.length >= 2 &&
    labels.every((label) => OPTION_LETTERS.includes(label)) &&
    labels.join(",") === expectedLabels.join(",");

  const cleared: string[] = [];
  for (const code of input.warningCodes) {
    if (!isOptionStructureWarningCode(code)) continue;
    if (code === "too_few_options" && options.length >= 2 && unique) cleared.push(code);
    else if (code === "unexpected_option_count" && options.length === expected && unique) cleared.push(code);
    else if (code === "option_labels_irregular" && sequential) cleared.push(code);
    else if (code === "explicit_answer_not_an_option" && hasSelected) cleared.push(code);
    else if (code === "text_between_options" && sequential && options.every((option) => option.text.length > 0)) {
      cleared.push(code);
    }
  }
  return [...new Set(cleared)];
}

/**
 * Merge staff acknowledgements with structure resolutions for the current options.
 * Drops option-structure codes that no longer clear (e.g. after removing C).
 */
export function mergeOptionStructureAcknowledgements(
  acknowledged: readonly string[],
  input: {
    options: WorkingOption[];
    correctOptionLabel?: string | null;
    expectedOptionCount?: number;
    warningCodes: string[];
  },
): string[] {
  const stillCleared = new Set(resolvedOptionStructureWarnings(input));
  const kept = acknowledged.filter(
    (code) => !isOptionStructureWarningCode(code) || stillCleared.has(code),
  );
  return [...new Set([...kept, ...stillCleared])];
}
