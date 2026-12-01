const EPS_ASSET_SRC = /^eps-asset:(.+)$/i;
const STORAGE_PATH = /^[0-9a-f-]{36}\/assets\//i;
const FIGURE_LINE = /^!\[([^\]]*)\]\((eps-asset:[^)\s]+)\)$/;

export type QuestionFigurePlacement = "question" | "explanation";

export type QuestionFigureRef = {
  alt: string;
  src: string;
  path: string;
  placement: QuestionFigurePlacement;
  lineIndex: number;
};

/** Storage object path from an `eps-asset:…` figure source, or null when not an import asset. */
export function epsAssetStoragePath(src: string): string | null {
  const match = EPS_ASSET_SRC.exec(src.trim());
  return match?.[1]?.trim() ?? null;
}

export function figureMarker(alt: string, path: string) {
  const safeAlt = (alt || "Figure").replace(/[\[\]]/g, "").trim() || "Figure";
  return `![${safeAlt}](eps-asset:${path})`;
}

function figuresInField(text: string, placement: QuestionFigurePlacement): QuestionFigureRef[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const figures: QuestionFigureRef[] = [];
  lines.forEach((line, lineIndex) => {
    const match = FIGURE_LINE.exec(line.trim());
    if (!match) return;
    const path = epsAssetStoragePath(match[2]);
    if (!path || !STORAGE_PATH.test(path) || path.includes("..")) return;
    figures.push({ alt: match[1], src: match[2], path, placement, lineIndex });
  });
  return figures;
}

/** Figures attached to the student prompt and the post-answer working field. */
export function listQuestionFigures(input: {
  questionText: string;
  explanation: string;
  modelAnswer: string;
  questionType: "objective" | "theory";
}): QuestionFigureRef[] {
  const working = input.questionType === "objective" ? input.explanation : input.modelAnswer;
  return [...figuresInField(input.questionText, "question"), ...figuresInField(working, "explanation")];
}

function rewriteFieldLines(text: string, rewrite: (lines: string[]) => string[]) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  return rewrite(lines).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function appendQuestionFigure(
  text: string,
  alt: string,
  path: string,
): string {
  const marker = figureMarker(alt, path);
  const trimmed = text.replace(/\s+$/u, "");
  return trimmed ? `${trimmed}\n\n${marker}` : marker;
}

export function replaceQuestionFigureAt(
  text: string,
  lineIndex: number,
  next: { alt: string; path: string } | null,
): string {
  return rewriteFieldLines(text, (lines) => {
    if (lineIndex < 0 || lineIndex >= lines.length) return lines;
    if (!FIGURE_LINE.test(lines[lineIndex].trim())) return lines;
    if (!next) {
      const copy = [...lines];
      copy.splice(lineIndex, 1);
      if (copy[lineIndex]?.trim() === "" && copy[lineIndex - 1]?.trim() === "") copy.splice(lineIndex, 1);
      return copy;
    }
    const copy = [...lines];
    copy[lineIndex] = figureMarker(next.alt, next.path);
    return copy;
  });
}

export function updateQuestionFigureAlt(text: string, lineIndex: number, alt: string): string {
  return rewriteFieldLines(text, (lines) => {
    if (lineIndex < 0 || lineIndex >= lines.length) return lines;
    const match = FIGURE_LINE.exec(lines[lineIndex].trim());
    if (!match) return lines;
    const path = epsAssetStoragePath(match[2]);
    if (!path) return lines;
    const copy = [...lines];
    copy[lineIndex] = figureMarker(alt, path);
    return copy;
  });
}

/** Editable body without `eps-asset` figure lines (figures are managed beside the field). */
export function stripQuestionFigureLines(text: string): string {
  return rewriteFieldLines(text, (lines) => lines.filter((line) => !FIGURE_LINE.test(line.trim())));
}

/**
 * Keep existing figure markers when the admin edits the visible body text so a retyped
 * stem cannot drop an already-attached asset path.
 */
export function withPreservedQuestionFigures(previous: string, nextBody: string): string {
  const figureLines = previous
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => FIGURE_LINE.test(line));
  const body = nextBody.replace(/\r\n?/g, "\n").replace(/\s+$/u, "");
  if (!figureLines.length) return body.trim();
  return (body ? `${body}\n\n` : "") + figureLines.join("\n\n");
}

/** Unique import-bucket object paths referenced in question markdown fields. */
export function collectEpsAssetPaths(...texts: string[]): string[] {
  const found = new Set<string>();
  for (const text of texts) {
    if (!text) continue;
    for (const match of text.matchAll(/eps-asset:([^)\s]+)/gi)) {
      const path = match[1]?.trim();
      if (path && STORAGE_PATH.test(path) && !path.includes("..")) found.add(path);
    }
  }
  return [...found];
}

/** `RichContent` resolver built from a map of storage paths (or full `eps-asset:` keys) to signed URLs. */
export function buildResolveAssetUrl(map: Record<string, string>): (src: string) => string | null {
  return (src: string) => {
    const direct = map[src];
    if (direct) return direct;
    const path = epsAssetStoragePath(src);
    return path ? map[path] ?? null : null;
  };
}

export function previewQuestionAssetTexts(question: {
  questionText: string;
  explanation: string;
  modelAnswer: string;
  points: { text: string }[];
}): string[] {
  return [question.questionText, question.explanation, question.modelAnswer, ...question.points.map((point) => point.text)];
}