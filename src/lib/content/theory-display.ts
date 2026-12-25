/**
 * Display rules shared by every surface that shows a theory question (import review,
 * admin preview, student exam, results and marking). Stored content is never changed:
 * these helpers only decide what to show so each label and prompt appears once.
 */

export type TheoryDisplayPart = { label: string | null | undefined; prompt: string | null | undefined };

export type TheoryStemIssue = "stem_equals_part" | "stem_contains_parts" | "ambiguous_stem";

const LEADING_LABEL = /^\s*(?:\(\s*[a-z0-9ivxαβγδ]{1,5}\s*\)|[a-h][.)])\s*/i;
const MIN_PROMPT_CHARS = 12;

function normalize(value: string): string {
  return value
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/[*_`#>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function labelKey(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

/** True when a part's stored prompt only repeats its label, e.g. "(a)" for part a. */
export function isLabelOnlyPrompt(label: string | null | undefined, prompt: string | null | undefined): boolean {
  const text = labelKey(prompt ?? "");
  if (!text) return true;
  return Boolean(label) && text === labelKey(label ?? "");
}

/** Prompt to show for a part; empty when the stored text is only the label. */
export function theoryPartPrompt(label: string | null | undefined, prompt: string | null | undefined): string {
  return isLabelOnlyPrompt(label, prompt) ? "" : (prompt ?? "");
}

/**
 * Stem to show above the part tree.
 *
 * - A stem identical to one part's prompt is hidden: the part already shows it.
 * - A stem that reproduces the parts (a raw body followed by the structured tree) keeps
 *   only its lead-in paragraphs before the first repeated part.
 * - When the overlap cannot be separated cleanly the stem is shown unchanged and the
 *   issue is reported, so nothing is silently dropped.
 */
export function theoryDisplayStem(
  stem: string | null | undefined,
  parts: TheoryDisplayPart[],
): { stem: string; issue: TheoryStemIssue | null } {
  const raw = stem ?? "";
  const whole = normalize(raw);
  if (!whole) return { stem: "", issue: null };

  const prompts = parts
    .map((part) => normalize(theoryPartPrompt(part.label, part.prompt)))
    .filter((prompt) => prompt.length >= MIN_PROMPT_CHARS);
  if (!prompts.length) return { stem: raw, issue: null };
  if (prompts.includes(whole)) return { stem: "", issue: "stem_equals_part" };

  const repeated = prompts.filter((prompt) => whole.includes(prompt));
  if (!repeated.length) return { stem: raw, issue: null };

  const paragraphs = raw.split(/\n+/);
  const kept: string[] = [];
  for (const paragraph of paragraphs) {
    const text = normalize(paragraph.replace(LEADING_LABEL, ""));
    const startsPart = LEADING_LABEL.test(paragraph) && text.length > 0;
    const hits = repeated.filter((prompt) => text.includes(prompt));
    if (!hits.length && !startsPart) {
      kept.push(paragraph);
      continue;
    }
    // A paragraph that mixes a repeated prompt with other wording cannot be split safely.
    const leftover = hits.reduce((rest, prompt) => rest.replace(prompt, " "), text).replace(/[^\p{L}\p{N}]+/gu, "");
    if (hits.length && leftover.length >= MIN_PROMPT_CHARS && !startsPart) {
      return { stem: raw, issue: "ambiguous_stem" };
    }
    break;
  }
  return { stem: kept.join("\n").trim(), issue: "stem_contains_parts" };
}
