/** The administrator's view of the Weekly Practice League. */
export type AdminLeagueCompetitor = { id: string; nickname: string; countryCode: string; avatarSeed: number; pace: number; active: boolean; points: number };
export type AdminLeagueMember = { studentId: string; nickname: string | null; countryCode: string; removed: boolean; removalReason: string | null; points: number; unscored: number };
export type AdminPracticeLeague = {
  enabled: boolean;
  targetParticipants: number;
  maxCompetitors: number;
  updatedAt: string;
  memberCount: number;
  activeThisWeek: number;
  leaguesThisWeek: number;
  competitors: AdminLeagueCompetitor[];
  members: AdminLeagueMember[];
};

export const LEAGUE_LIMITS = { target: [5, 30], competitors: [0, 29] } as const;

export function leagueSettingsValid(target: number, competitors: number) {
  const within = (value: number, [low, high]: readonly [number, number]) => Number.isInteger(value) && value >= low && value <= high;
  return within(target, LEAGUE_LIMITS.target) && within(competitors, LEAGUE_LIMITS.competitors);
}

export function parseAdminPracticeLeague(data: unknown): AdminPracticeLeague | null {
  const row = data && typeof data === "object" ? (data as Partial<AdminPracticeLeague>) : null;
  if (!row || typeof row.enabled !== "boolean" || typeof row.updatedAt !== "string" || !Array.isArray(row.competitors) || !Array.isArray(row.members)) return null;
  return {
    enabled: row.enabled,
    targetParticipants: Number(row.targetParticipants) || 20,
    maxCompetitors: Number(row.maxCompetitors) || 0,
    updatedAt: row.updatedAt,
    memberCount: Number(row.memberCount) || 0,
    activeThisWeek: Number(row.activeThisWeek) || 0,
    leaguesThisWeek: Number(row.leaguesThisWeek) || 0,
    competitors: row.competitors,
    members: row.members,
  };
}
