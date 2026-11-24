const EPS_ASSET_SRC = /^eps-asset:(.+)$/i;
const STORAGE_PATH = /^[0-9a-f-]{36}\/assets\//i;

/** Storage object path from an `eps-asset:…` figure source, or null when not an import asset. */
export function epsAssetStoragePath(src: string): string | null {
  const match = EPS_ASSET_SRC.exec(src.trim());
  return match?.[1]?.trim() ?? null;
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