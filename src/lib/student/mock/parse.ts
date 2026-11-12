import { parsePracticeSession } from "../practice/rpc-parse.ts";
import type { MockSession } from "./types.ts";

export function parseMockSession(raw: unknown): MockSession {
  const row = (raw ?? {}) as Record<string, unknown>;
  const base = parsePracticeSession(raw);
  if (row.learningMode !== "mock" || base.mode !== "mock") throw new Error("INCOMPATIBLE_MOCK");
  return { ...base, mode: "mock", expiresAt: row.expiresAt ? String(row.expiresAt) : null, serverNow: row.serverNow ? String(row.serverNow) : null };
}
