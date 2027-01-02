/** Weekly Practice League: the shape the server sends, and the sums shown beside it. Nothing here awards points. */
export type LeagueRow = {
  key: string;
  /** A simulated practice competitor, never a student. */
  practice: boolean;
  nickname: string | null;
  countryCode: string;
  avatarSeed: number;
  points: number;
  position: number;
  isYou: boolean;
  /** Places gained since this time yesterday; null on the first day of the week. */
  change: number | null;
};

export type PracticeLeague = {
  joined: boolean;
  removed: boolean;
  hasNickname: boolean;
  resetsAt: string;
  serverTime: string;
  todayPoints: number | null;
  dailyLimit: number;
  rows: LeagueRow[];
};

const number = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0);

function parseRow(value: unknown): LeagueRow[] {
  const row = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  if (!row || typeof row.key !== "string") return [];
  return [{
    key: row.key,
    practice: row.practice === true,
    nickname: typeof row.nickname === "string" && row.nickname ? row.nickname : null,
    countryCode: typeof row.countryCode === "string" ? row.countryCode : "",
    avatarSeed: Math.max(0, Math.trunc(number(row.avatarSeed))),
    points: Math.max(0, Math.trunc(number(row.points))),
    position: Math.max(1, Math.trunc(number(row.position))),
    isYou: row.isYou === true,
    change: row.change === null || row.change === undefined ? null : Math.trunc(number(row.change)),
  }];
}

/** Null when the league is switched off or the answer is not usable, so the page simply leaves it out. */
export function parsePracticeLeague(data: unknown): PracticeLeague | null {
  const row = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  if (!row || row.enabled !== true || !Array.isArray(row.rows) || typeof row.resetsAt !== "string" || typeof row.serverTime !== "string") return null;
  return {
    joined: row.joined === true,
    removed: row.removed === true,
    hasNickname: row.hasNickname === true,
    resetsAt: row.resetsAt,
    serverTime: row.serverTime,
    todayPoints: row.todayPoints === null || row.todayPoints === undefined ? null : Math.max(0, number(row.todayPoints)),
    dailyLimit: number(row.dailyLimit) || 200,
    rows: row.rows.flatMap(parseRow).sort((a, b) => a.position - b.position),
  };
}

export const yourRow = (rows: readonly LeagueRow[]) => rows.find((row) => row.isYou) ?? null;

/** Points needed to take a place. Level points are enough against a practice competitor, not against a student. */
export function pointsToPass(you: LeagueRow, other: LeagueRow) {
  return Math.max(1, other.points - you.points + (other.practice ? 0 : 1));
}

export type LeagueMessage =
  | { key: "start" }
  | { key: "first" }
  | { key: "podium" | "close" | "climb"; points: number; position: number };

/** One honest sentence taken from the real table. */
export function leagueMessage(rows: readonly LeagueRow[]): LeagueMessage | null {
  const you = yourRow(rows);
  if (!you) return null;
  if (you.points === 0) return { key: "start" };
  if (you.position === 1) return { key: "first" };
  const next = rows.find((row) => row.position === you.position - 1);
  const third = rows.find((row) => row.position === 3);
  if (you.position <= 3 && next) return { key: "podium", points: pointsToPass(you, next), position: next.position };
  if (you.position <= 8 && third) return { key: "close", points: pointsToPass(you, third), position: 3 };
  return next ? { key: "climb", points: pointsToPass(you, next), position: next.position } : null;
}

/** Top three, then the student with the neighbours on each side. Used by the dashboard preview. */
export function leaguePreview(rows: readonly LeagueRow[]) {
  const you = yourRow(rows);
  const wanted = new Set([1, 2, 3, ...(you ? [you.position - 1, you.position, you.position + 1] : [4, 5])]);
  return rows.filter((row) => wanted.has(row.position));
}

export function timeLeft(resetsAt: string, now: number) {
  const minutes = Math.max(0, Math.floor((Date.parse(resetsAt) - now) / 60000));
  return { days: Math.floor(minutes / 1440), hours: Math.floor((minutes % 1440) / 60), minutes: minutes % 60 };
}
