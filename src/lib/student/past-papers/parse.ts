import { parsePracticeSession } from "../practice/rpc-parse.ts";
import type { PastPaperSession } from "./types.ts";

export function parsePastPaperSession(raw: unknown): PastPaperSession {
  const row = (raw ?? {}) as Record<string, unknown>;
  const base = parsePracticeSession(raw);
  if (row.learningMode !== "past_paper" || !row.paper || typeof row.paper !== "object") throw new Error("INCOMPATIBLE_PAST_PAPER");
  const paper = row.paper as Record<string, unknown>;
  return {
    ...base,
    mode: "practice",
    learningMode: "past_paper",
    expiresAt: row.expiresAt ? String(row.expiresAt) : null,
    serverNow: row.serverNow ? String(row.serverNow) : null,
    paper: {
      paperId: String(paper.paperId), title: paper.title ? String(paper.title) : null,
      year: Number(paper.year), paperType: String(paper.paperType), durationMinutes: Number(paper.durationMinutes),
      instructions: paper.instructions ? String(paper.instructions) : null, questionCount: Number(paper.questionCount),
    },
    questions: base.questions.map((item, index) => ({
      ...item,
      flagged: Boolean(((Array.isArray(row.questions) ? row.questions[index] : {}) as Record<string, unknown>).flagged),
    })),
  };
}

export function remainingPastPaperMs(expiresAt: string | null, serverNow: string | null, elapsedMs: number) {
  if (!expiresAt || !serverNow) return null;
  return Math.max(0, Date.parse(expiresAt) - Date.parse(serverNow) - Math.max(0, elapsedMs));
}
