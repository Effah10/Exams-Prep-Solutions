/**
 * Proposes a deterministic theory stem repair: paragraphs (separated by blank lines) that
 * repeat one of the question's own part prompts are removed and everything else is kept in
 * order. Mirrors the validation in admin_apply_theory_stem_repair, so a proposal shown to
 * staff is exactly what the server will accept. Nothing is changed until staff apply it.
 */

export type StemRepairPart = { label: string | null | undefined; prompt: string | null | undefined };

export type StemRepairProposal = {
  next: string;
  kept: string[];
  removed: string[];
};

const MIN_REMOVED_CHARS = 12;

function key(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function stemParagraphs(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
}

function classify(stem: string | null | undefined, parts: StemRepairPart[]) {
  const paragraphs = stemParagraphs(stem ?? "");
  const partKeys = parts.map((part) => key(`${part.label ?? ""} ${part.prompt ?? ""}`)).filter(Boolean);
  const joined = partKeys.join("|");
  const kept: string[] = [];
  const removed: string[] = [];
  for (const paragraph of paragraphs) {
    const paragraphKey = key(paragraph);
    if (partKeys.length && paragraphKey.length >= MIN_REMOVED_CHARS && joined.includes(paragraphKey)) removed.push(paragraph);
    else kept.push(paragraph);
  }
  return { kept, removed };
}

export function proposeStemRepair(stem: string | null | undefined, parts: StemRepairPart[]): StemRepairProposal | null {
  const { kept, removed } = classify(stem, parts);
  if (!removed.length || !kept.length) return null;
  return { next: kept.join("\n\n"), kept, removed };
}

/**
 * True when every stem paragraph repeats a part. The stem cannot be emptied automatically,
 * and the shared renderer already shows that text once, so this needs a manual edit.
 */
export function stemOnlyRepeatsParts(stem: string | null | undefined, parts: StemRepairPart[]): boolean {
  const { kept, removed } = classify(stem, parts);
  return removed.length > 0 && kept.length === 0;
}
