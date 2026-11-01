import type {
  RankingBestStanding,
  RankingBoard,
  RankingFilters,
  RankingOverview,
  RankingPage,
  RankingPaperOption,
  RankingPaperStanding,
  RankingParticipation,
  RankingPodiumPlace,
  RankingRecent,
  RankingRow,
  RankingStanding,
  RankingSummary,
  RankingVisibility,
} from "./types";

const PRIVATE_KEYS = new Set([
  "email",
  "fullName",
  "full_name",
  "phone",
  "studentId",
  "student_id",
  "attemptId",
  "attempt_id",
  "avatar",
  "avatarPath",
  "avatar_path",
  "correctOptionId",
  "correctOption",
  "answerKey",
  "answer_key",
  "explanation",
]);

const VISIBILITIES = new Set<RankingVisibility>([
  "visible",
  "withdrawn",
  "excluded",
  "inactive",
  "pending_deletion",
  "attempt_closed",
]);

export function containsPrivateRankingField(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some(containsPrivateRankingField);
  return Object.entries(value).some(
    ([key, child]) => PRIVATE_KEYS.has(key) || containsPrivateRankingField(child),
  );
}

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function text(value: unknown, max = 180) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) return null;
  return trimmed;
}

function num(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function integer(value: unknown) {
  const parsed = num(value);
  if (parsed === null || !Number.isInteger(parsed)) return null;
  return parsed;
}

function visibility(value: unknown): RankingVisibility {
  return typeof value === "string" && VISIBILITIES.has(value as RankingVisibility)
    ? (value as RankingVisibility)
    : "attempt_closed";
}

function participation(value: unknown): RankingParticipation {
  const row = record(value);
  return {
    participate: row?.participate === true,
    nickname: text(row?.nickname, 20),
    withdrawn: row?.withdrawn === true,
    hiddenEntryCount: Math.max(0, integer(row?.hiddenEntryCount) ?? 0),
    previousEntriesStayHidden: row?.previousEntriesStayHidden === true,
  };
}

function row(value: unknown): RankingRow | null {
  const item = record(value);
  const entryId = text(item?.entryId, 64);
  const rank = integer(item?.rank);
  const score = num(item?.score);
  if (!entryId || rank === null || rank < 1 || score === null) return null;
  return {
    entryId,
    nickname: text(item?.nickname, 20),
    nicknameRedacted: item?.nicknameRedacted === true,
    rank,
    score,
    isYou: item?.isYou === true,
  };
}

function podium(value: unknown): RankingPodiumPlace[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const place = record(item);
    const rank = integer(place?.rank);
    if (rank === null || rank < 1 || rank > 3) return [];
    const entries = Array.isArray(place?.entries) ? place.entries.flatMap((entry) => {
      const parsed = row(entry);
      return parsed && parsed.rank === rank ? [parsed] : [];
    }) : [];
    return [{ rank, more: Math.max(0, integer(place?.more) ?? 0), entries }];
  });
}

function standing(value: unknown): RankingStanding | null {
  const item = record(value);
  const entryId = text(item?.entryId, 64);
  const score = num(item?.score);
  const cohortId = text(item?.cohortId, 64);
  const version = integer(item?.version);
  if (!entryId || score === null || !cohortId || version === null) return null;
  return {
    entryId,
    nickname: text(item?.nickname, 20),
    nicknameRedacted: item?.nicknameRedacted === true,
    score,
    rank: integer(item?.rank),
    topPercent: integer(item?.topPercent),
    participants: Math.max(0, integer(item?.participants) ?? 0),
    average: num(item?.average),
    ready: item?.ready === true,
    visibility: visibility(item?.visibility),
    cohortId,
    version,
    onThisCohort: item?.onThisCohort === true,
  };
}

function recent(value: unknown): RankingRecent | null {
  const item = record(value);
  const paperId = text(item?.paperId, 64);
  const subjectSlug = text(item?.subjectSlug, 80);
  const subjectName = text(item?.subjectName, 120);
  const cohortId = text(item?.cohortId, 64);
  const score = num(item?.score);
  const version = integer(item?.version);
  if (!paperId || !subjectSlug || !subjectName || !cohortId || score === null || version === null) return null;
  return {
    paperId,
    subjectSlug,
    subjectName,
    title: text(item?.title),
    year: integer(item?.year),
    cohortId,
    version,
    versionCount: Math.max(1, integer(item?.versionCount) ?? 1),
    durationMinutes: Math.max(0, integer(item?.durationMinutes) ?? 0),
    questionCount: Math.max(0, integer(item?.questionCount) ?? 0),
    score,
    participants: Math.max(0, integer(item?.participants) ?? 0),
    average: num(item?.average),
    ready: item?.ready === true,
    rank: integer(item?.rank),
    topPercent: integer(item?.topPercent),
    visibility: visibility(item?.visibility),
  };
}

function filters(value: unknown): RankingFilters {
  const item = record(value);
  const subjects = Array.isArray(item?.subjects)
    ? item.subjects.flatMap((subject) => {
        const rowItem = record(subject);
        const slug = text(rowItem?.slug, 80);
        const name = text(rowItem?.name, 120);
        return slug && name ? [{ slug, name }] : [];
      })
    : [];
  const papers = Array.isArray(item?.papers)
    ? item.papers.flatMap((paper) => {
        const rowItem = record(paper);
        const id = text(rowItem?.id, 64);
        const subjectSlug = text(rowItem?.subjectSlug, 80);
        const subjectName = text(rowItem?.subjectName, 120);
        if (!id || !subjectSlug || !subjectName) return [];
        const cohorts = Array.isArray(rowItem?.cohorts)
          ? rowItem.cohorts.flatMap((cohort) => {
              const cohortRow = record(cohort);
              const cohortId = text(cohortRow?.id, 64);
              const version = integer(cohortRow?.version);
              if (!cohortId || version === null) return [];
              return [{
                id: cohortId,
                version,
                durationMinutes: Math.max(0, integer(cohortRow?.durationMinutes) ?? 0),
                questionCount: Math.max(0, integer(cohortRow?.questionCount) ?? 0),
              }];
            })
          : [];
        return [{
          id,
          subjectSlug,
          subjectName,
          title: text(rowItem?.title),
          year: integer(rowItem?.year),
          paperType: (rowItem?.paperType === "theory"
            ? "theory"
            : rowItem?.paperType === "objective"
              ? "objective"
              : null) as RankingPaperOption["paperType"],
          cohorts,
        }];
      })
    : [];
  return { subjects, papers };
}

function board(value: unknown): RankingBoard | null {
  const item = record(value);
  const paperId = text(item?.paperId, 64);
  const subjectSlug = text(item?.subjectSlug, 80);
  const subjectName = text(item?.subjectName, 120);
  if (!paperId || !subjectSlug || !subjectName) return null;
  return {
    paperId,
    subjectSlug,
    subjectName,
    title: text(item?.title),
    year: integer(item?.year),
    cohortId: text(item?.cohortId, 64),
    version: integer(item?.version),
    versionCount: Math.max(0, integer(item?.versionCount) ?? 0),
    durationMinutes: integer(item?.durationMinutes),
    questionCount: Math.max(0, integer(item?.questionCount) ?? 0),
    participants: Math.max(0, integer(item?.participants) ?? 0),
    average: num(item?.average),
    ready: item?.ready === true,
    page: Math.max(1, integer(item?.page) ?? 1),
    pageSize: Math.max(1, integer(item?.pageSize) ?? 20),
    total: Math.max(0, integer(item?.total) ?? 0),
    podium: podium(item?.podium),
    rows: Array.isArray(item?.rows) ? item.rows.flatMap((entry) => {
      const parsed = row(entry);
      return parsed ? [parsed] : [];
    }) : [],
    you: standing(item?.you),
  };
}

function paperStanding(value: unknown): RankingPaperStanding | null {
  const item = record(value);
  const entryId = text(item?.entryId, 64);
  const paperId = text(item?.paperId, 64);
  const subjectSlug = text(item?.subjectSlug, 80);
  const subjectName = text(item?.subjectName, 120);
  const cohortId = text(item?.cohortId, 64);
  const score = num(item?.score);
  const version = integer(item?.version);
  if (!entryId || !paperId || !subjectSlug || !subjectName || !cohortId || score === null || version === null) {
    return null;
  }
  return {
    entryId,
    paperId,
    subjectSlug,
    subjectName,
    title: text(item?.title),
    year: integer(item?.year),
    cohortId,
    version,
    versionCount: Math.max(1, integer(item?.versionCount) ?? 1),
    durationMinutes: Math.max(0, integer(item?.durationMinutes) ?? 0),
    questionCount: Math.max(0, integer(item?.questionCount) ?? 0),
    score,
    participants: Math.max(0, integer(item?.participants) ?? 0),
    average: num(item?.average),
    ready: item?.ready === true,
    rank: integer(item?.rank),
    topPercent: integer(item?.topPercent),
    visibility: visibility(item?.visibility),
  };
}

function bestStanding(value: unknown): RankingBestStanding | null {
  const item = record(value);
  const rank = integer(item?.rank);
  const paperId = text(item?.paperId, 64);
  const subjectSlug = text(item?.subjectSlug, 80);
  const subjectName = text(item?.subjectName, 120);
  const cohortId = text(item?.cohortId, 64);
  const score = num(item?.score);
  if (rank === null || rank < 1 || !paperId || !subjectSlug || !subjectName || !cohortId || score === null) {
    return null;
  }
  return {
    rank,
    topPercent: integer(item?.topPercent),
    participants: Math.max(0, integer(item?.participants) ?? 0),
    paperId,
    subjectSlug,
    subjectName,
    title: text(item?.title),
    year: integer(item?.year),
    cohortId,
    score,
  };
}

function overview(value: unknown): RankingOverview | null {
  const item = record(value);
  if (!item) return null;
  return {
    papersRanked: Math.max(0, integer(item.papersRanked) ?? 0),
    nickname: text(item.nickname, 20),
    participate: item.participate === true,
    withdrawn: item.withdrawn === true,
    best: bestStanding(item.best),
  };
}

function papers(value: unknown): RankingPaperStanding[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const parsed = paperStanding(item);
    return parsed ? [parsed] : [];
  });
}

export function parseRankingPage(value: unknown): RankingPage | null {
  const item = record(value);
  if (!item) return null;
  return {
    participation: participation(item.participation),
    filters: filters(item.filters),
    recent: recent(item.recent),
    overview: overview(item.overview),
    papers: papers(item.papers),
    board: board(item.board),
  };
}

export function parseRankingSummary(value: unknown): RankingSummary | null {
  const item = record(value);
  if (!item) return null;
  return {
    participation: participation(item.participation),
    recent: recent(item.recent),
    overview: overview(item.overview),
    papers: papers(item.papers),
  };
}

export function parseRankingParticipation(value: unknown): RankingParticipation | null {
  const item = record(value);
  if (!item || !("participate" in item)) return null;
  return participation(item);
}
