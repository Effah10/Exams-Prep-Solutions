export type RankingModerationItem = {
  entryId: string;
  nickname: string;
  nicknameFrozen: string;
  nicknameRedacted: boolean;
  score: number;
  paperTitle: string | null;
  subjectName: string;
  year: number | null;
  cohortVersion: number;
  excluded: boolean;
  withdrawn: boolean;
  visibility: string;
  attemptStatus: string;
};

export type RankingModerationQueue = {
  total: number;
  items: RankingModerationItem[];
};

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function num(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && Number.isFinite(Number(value))) return Number(value);
  return null;
}

export function parseRankingModerationQueue(value: unknown): RankingModerationQueue | null {
  const row = record(value);
  if (!row || !Array.isArray(row.items)) return null;
  const items = row.items.flatMap((item) => {
    const entry = record(item);
    const entryId = text(entry?.entryId);
    const nickname = text(entry?.nickname);
    const nicknameFrozen = text(entry?.nicknameFrozen);
    const score = num(entry?.score);
    const subjectName = text(entry?.subjectName);
    const cohortVersion = num(entry?.cohortVersion);
    const attemptStatus = text(entry?.attemptStatus);
    if (!entryId || !nickname || !nicknameFrozen || score === null || !subjectName || cohortVersion === null || !attemptStatus) {
      return [];
    }
    return [{
      entryId,
      nickname,
      nicknameFrozen,
      nicknameRedacted: entry?.nicknameRedacted === true,
      score,
      paperTitle: text(entry?.paperTitle),
      subjectName,
      year: num(entry?.year),
      cohortVersion,
      excluded: entry?.excluded === true,
      withdrawn: entry?.withdrawn === true,
      visibility: text(entry?.visibility) ?? "attempt_closed",
      attemptStatus,
    }];
  });
  return { total: typeof row.total === "number" ? row.total : items.length, items };
}

export function rankingReasonProblem(reason: string) {
  const trimmed = reason.trim();
  if (trimmed.length < 8 || trimmed.length > 500) return "reason";
  return null;
}
