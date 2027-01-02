/**
 * Reads marks that are printed in an examination document. Pure.
 * Nothing is estimated here: when the paper prints no marks, they stay unknown.
 */

type MarkedPart = { prompt: string; marks: number | null; parts: MarkedPart[] };
type MarkedQuestion<P> = { prompt: string; sourceLabel: string | null; totalMarks?: number | null; parts: P[] };

const NUMBER = String.raw`(\d{1,3}(?:\.\d{1,2})?|½|\d{1,3}½)`;
const WORD = String.raw`(?:marks?|mks?|pts?|points?)`;
/** "[3 marks]", "(3 mks)", "– 3 marks" or "Total: 20 marks" at the end of a line. */
const AT_END = new RegExp(String.raw`(?:[[(]\s*(?:total\s*(?:=|:)?\s*)?${NUMBER}\s*${WORD}\.?\s*[\])]|(?:[-–—:]|\btotal\b\s*(?:=|:)?)\s*${NUMBER}\s*${WORD})\s*\.?\s*$`, "i");
const BARE = /\[\s*(\d{1,2}(?:\.5)?)\s*\]\s*$/;
const TOTAL = new RegExp(String.raw`\btotal\b\s*(?:marks?)?\s*(?:=|:|-)?\s*${NUMBER}\s*${WORD}?`, "i");
const HEADING = new RegExp(String.raw`^\s*(?:question\s*)?\d{0,2}\s*[.:)]?\s*[[(]\s*${NUMBER}\s*${WORD}\.?\s*[\])]`, "i");
const EACH = [
  new RegExp(String.raw`\b(?:each|every)\s+question\s+(?:carries|is\s+worth|attracts)\s+(?:a\s+(?:total|maximum)\s+of\s+)?${NUMBER}\s*${WORD}`, "i"),
  new RegExp(String.raw`\bquestions?\s+(?:carry|carries|are\s+worth)\s+${NUMBER}\s*${WORD}\s+each\b`, "i"),
  new RegExp(String.raw`\b(?:all\s+)?questions?\s+carry\s+(?:equal\s+marks\s*(?:of|\(|:|-)\s*)${NUMBER}`, "i"),
];

function value(raw: string | undefined): number | null {
  if (!raw) return null;
  const amount = raw.endsWith("½") ? Number(raw.slice(0, -1) || 0) + 0.5 : Number(raw);
  return Number.isFinite(amount) && amount > 0 && amount <= 200 ? amount : null;
}

const plain = (text: string) => text.replace(/\*+|_{2,}/g, "");
const lines = (text: string) => plain(text).split(/\n+/).map((line) => line.trim()).filter(Boolean);

/** Marks printed at the end of a question or part. Two different amounts are ambiguous, so neither is used. */
export function printedMarks(prompt: string, allowBare = false): number | null {
  const found = new Set<number>();
  for (const line of lines(prompt)) {
    const match = AT_END.exec(line);
    const amount = value(match?.[1] ?? match?.[2]) ?? (allowBare ? value(BARE.exec(line)?.[1]) : null);
    if (amount) found.add(amount);
  }
  return found.size === 1 ? [...found][0] : null;
}

/** "Each question carries 20 marks." applies to every question under that instruction. */
export function marksForEachQuestion(instructions: string[]): number | null {
  const found = new Set<number>();
  for (const text of instructions) {
    for (const pattern of EACH) {
      const amount = value(pattern.exec(plain(text))?.[1]);
      if (amount) found.add(amount);
    }
  }
  return found.size === 1 ? [...found][0] : null;
}

function leaves(parts: MarkedPart[]): MarkedPart[] {
  return parts.flatMap((part) => (part.parts.length ? leaves(part.parts) : [part]));
}

function sum(parts: MarkedPart[]): number | null {
  const all = parts.map((part) => (part.parts.length ? sum(part.parts) ?? part.marks : part.marks));
  return all.length && all.every((marks) => marks !== null)
    ? Math.round(all.reduce<number>((total, marks) => total + (marks ?? 0), 0) * 100) / 100 : null;
}

/**
 * Fills part marks and the question total from the printed text. A printed total that
 * disagrees with the parts is kept as printed, so the review screen shows the conflict.
 */
export function withPrintedMarks<P extends MarkedPart, Q extends MarkedQuestion<P>>(question: Q, eachQuestion: number | null): Q & { totalMarks: number | null } {
  // A lone "[3]" may be a reference or a set. It counts only when most parts use the same style.
  const all = leaves(question.parts);
  const bare = all.filter((part) => lines(part.prompt).some((line) => BARE.test(line))).length;
  const allowBare = bare >= 2 && bare * 2 >= all.length;
  const read = (part: MarkedPart): MarkedPart => ({
    ...part,
    marks: part.marks ?? printedMarks(part.prompt, allowBare),
    parts: part.parts.map(read),
  });
  const parts = question.parts.map(read) as P[];
  const text = lines(question.prompt);
  const stated = value(HEADING.exec(plain(question.sourceLabel ?? ""))?.[1])
    ?? value(text.map((line) => HEADING.exec(line)?.[1]).find(Boolean))
    ?? value(text.map((line) => TOTAL.exec(line)?.[1]).find(Boolean))
    ?? value(all.flatMap((part) => lines(part.prompt)).map((line) => TOTAL.exec(line)?.[1]).find(Boolean))
    ?? printedMarks(question.prompt);
  return { ...question, parts, totalMarks: question.totalMarks ?? stated ?? sum(parts) ?? eachQuestion };
}
