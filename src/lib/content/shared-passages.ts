/**
 * Detects passages repeated verbatim across consecutive questions so they can be stored once.
 * Only exact, sentence-aligned repeats of at least MIN_PASSAGE_CHARS qualify: similar wording
 * is never enough. stripSharedPassage mirrors public.exam_passage_strip (migration 174).
 */

export const MIN_PASSAGE_CHARS = 150;
const MIN_SENTENCES = 2;

export type PassageQuestion = { id: string; sourceNumber: number | null; text: string; passageId?: string | null };

export type PassageCandidate = {
  body: string;
  kind: "passage" | "poem";
  questionIds: string[];
  sourceNumbers: number[];
  items: Array<{ questionId: string; expectedText: string; newText: string }>;
};

type Span = { start: number; end: number; key: string };

function sentenceSpans(value: string): Span[] {
  const spans: Span[] = [];
  const boundary = /(?:[.!?]["”’)\]]*|:)[ \t]+|\n+/g;
  let start = 0;
  for (const match of value.matchAll(boundary)) {
    const end = (match.index ?? 0) + match[0].replace(/[ \t\n]+$/, "").length;
    if (end > start) spans.push(span(value, start, end));
    start = (match.index ?? 0) + match[0].length;
  }
  if (start < value.length) spans.push(span(value, start, value.length));
  return spans.filter((item) => item.key);
}

function span(value: string, start: number, end: number): Span {
  return { start, end, key: value.slice(start, end).replace(/\s+/g, " ").trim() };
}

/** Longest run of identical consecutive sentences shared by both texts, as an exact substring of a. */
function sharedRun(a: string, b: string): string | null {
  const left = sentenceSpans(a);
  const right = sentenceSpans(b);
  let best = { length: 0, end: -1 };
  const previous = new Array<number>(right.length + 1).fill(0);
  for (let i = 1; i <= left.length; i += 1) {
    let diagonal = 0;
    for (let j = 1; j <= right.length; j += 1) {
      const above = previous[j];
      previous[j] = left[i - 1].key === right[j - 1].key ? diagonal + 1 : 0;
      if (previous[j] > best.length) best = { length: previous[j], end: i - 1 };
      diagonal = above;
    }
  }
  if (best.length < MIN_SENTENCES) return null;
  const first = left[best.end - best.length + 1];
  const last = left[best.end];
  const body = a.slice(first.start, last.end).trim();
  return body.length >= MIN_PASSAGE_CHARS && b.includes(body) ? body : null;
}

export function stripSharedPassage(value: string, body: string): string {
  return value
    .split(body)
    .join("")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^[ \n\t\r]+|[ \n\t\r]+$/g, "")
    .replace(/:$/, ".");
}

function looksLikePoem(body: string): boolean {
  const lines = body.split("\n").filter((line) => line.trim());
  return lines.length >= 4 && lines.every((line) => line.trim().length <= 70);
}

export function findSharedPassages(questions: PassageQuestion[]): PassageCandidate[] {
  const ordered = [...questions]
    .filter((question) => !question.passageId && question.text.length >= MIN_PASSAGE_CHARS)
    .sort((a, b) => (a.sourceNumber ?? 0) - (b.sourceNumber ?? 0));
  const out: PassageCandidate[] = [];
  let index = 0;
  while (index < ordered.length - 1) {
    const body = sharedRun(ordered[index].text, ordered[index + 1].text);
    if (!body) {
      index += 1;
      continue;
    }
    let end = index + 1;
    while (end + 1 < ordered.length && ordered[end + 1].text.includes(body)) end += 1;
    const members = ordered.slice(index, end + 1);
    const items = members.map((question) => ({
      questionId: question.id,
      expectedText: question.text,
      newText: stripSharedPassage(question.text, body),
    }));
    if (items.every((item) => item.newText.length >= 3)) {
      out.push({
        body,
        kind: looksLikePoem(body) ? "poem" : "passage",
        questionIds: members.map((question) => question.id),
        sourceNumbers: members.map((question) => question.sourceNumber ?? 0),
        items,
      });
    }
    index = end + 1;
  }
  return out;
}
