import "server-only";

import { collectEpsAssetPaths } from "@/lib/content/eps-assets";
import { signImportAsset } from "@/lib/import/import-storage";
import type { PracticeSessionPayload } from "@/lib/student/practice/types";
import type { PastPaperSession, TheoryPastPaperSession } from "@/lib/student/past-papers/types";

export async function signEpsAssetPaths(paths: string[]): Promise<Record<string, string>> {
  const unique = collectEpsAssetPaths(...paths.map((path) => `eps-asset:${path}`));
  const urls: Record<string, string> = {};
  await Promise.all(
    unique.map(async (path) => {
      try {
        urls[path] = await signImportAsset(path);
      } catch {
        /* missing object — leave unresolved in preview */
      }
    }),
  );
  return urls;
}

export function theorySessionAssetTexts(session: TheoryPastPaperSession): string[] {
  const texts: string[] = [];
  for (const item of session.questions) {
    texts.push(item.question.questionText);
    for (const node of item.question.nodes) {
      if (node.prompt) texts.push(node.prompt);
    }
  }
  return texts;
}

export async function signTheorySessionAssets(session: TheoryPastPaperSession): Promise<TheoryPastPaperSession> {
  const paths = collectEpsAssetPaths(...theorySessionAssetTexts(session));
  if (!paths.length) return session;
  const assetUrls = await signEpsAssetPaths(paths);
  if (!Object.keys(assetUrls).length) return session;
  return { ...session, assetUrls };
}

type ObjectiveLearningSession = (PracticeSessionPayload | PastPaperSession) & {
  assetUrls?: Record<string, string>;
};

export function objectiveSessionAssetTexts(session: ObjectiveLearningSession): string[] {
  const texts: string[] = [];
  for (const item of session.questions) {
    texts.push(item.question.questionText);
    if (item.feedback?.explanation) texts.push(item.feedback.explanation);
  }
  for (const item of session.review ?? []) {
    texts.push(item.question.questionText);
    if (item.explanation) texts.push(item.explanation);
  }
  return texts;
}

/** Sign eps-asset figures for objective mock / past-paper / practice sessions. */
export async function signObjectiveSessionAssets<T extends ObjectiveLearningSession>(session: T): Promise<T> {
  const paths = collectEpsAssetPaths(...objectiveSessionAssetTexts(session));
  if (!paths.length) return session;
  const assetUrls = await signEpsAssetPaths(paths);
  if (!Object.keys(assetUrls).length) return session;
  return { ...session, assetUrls };
}