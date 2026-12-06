export type RankingVisibility =
  | "visible"
  | "withdrawn"
  | "excluded"
  | "inactive"
  | "pending_deletion"
  | "attempt_closed";

export type RankingParticipation = {
  participate: boolean;
  nickname: string | null;
  withdrawn: boolean;
  hiddenEntryCount: number;
  previousEntriesStayHidden?: boolean;
};

export type RankingCohortOption = {
  id: string;
  version: number;
  durationMinutes: number;
  questionCount: number;
};

export type RankingPaperOption = {
  id: string;
  subjectSlug: string;
  subjectName: string;
  title: string | null;
  year: number | null;
  paperType: "objective" | "theory" | null;
  cohorts: RankingCohortOption[];
};

export type RankingFilters = {
  subjects: { slug: string; name: string }[];
  papers: RankingPaperOption[];
};

export type RankingRow = {
  entryId: string;
  nickname: string | null;
  nicknameRedacted: boolean;
  rank: number;
  score: number;
  isYou: boolean;
};

export type RankingPodiumPlace = {
  rank: number;
  more: number;
  entries: RankingRow[];
};

export type RankingStanding = {
  entryId: string;
  nickname: string | null;
  nicknameRedacted: boolean;
  score: number;
  rank: number | null;
  topPercent: number | null;
  participants: number;
  average: number | null;
  ready: boolean;
  visibility: RankingVisibility;
  cohortId: string;
  version: number;
  onThisCohort: boolean;
};

export type RankingBoard = {
  paperId: string;
  subjectSlug: string;
  subjectName: string;
  title: string | null;
  year: number | null;
  cohortId: string | null;
  version: number | null;
  versionCount: number;
  durationMinutes: number | null;
  questionCount: number;
  participants: number;
  average: number | null;
  ready: boolean;
  page: number;
  pageSize: number;
  total: number;
  podium: RankingPodiumPlace[];
  rows: RankingRow[];
  you: RankingStanding | null;
};

export type RankingRecent = {
  paperId: string;
  subjectSlug: string;
  subjectName: string;
  title: string | null;
  year: number | null;
  cohortId: string;
  version: number;
  versionCount: number;
  durationMinutes: number;
  questionCount: number;
  score: number;
  participants: number;
  average: number | null;
  ready: boolean;
  rank: number | null;
  topPercent: number | null;
  visibility: RankingVisibility;
};

export type RankingPaperStanding = {
  entryId: string;
  paperId: string;
  subjectSlug: string;
  subjectName: string;
  title: string | null;
  year: number | null;
  cohortId: string;
  version: number;
  versionCount: number;
  durationMinutes: number;
  questionCount: number;
  score: number;
  participants: number;
  average: number | null;
  ready: boolean;
  rank: number | null;
  topPercent: number | null;
  visibility: RankingVisibility;
};

export type RankingBestStanding = {
  rank: number;
  topPercent: number | null;
  participants: number;
  paperId: string;
  subjectSlug: string;
  subjectName: string;
  title: string | null;
  year: number | null;
  cohortId: string;
  score: number;
};

export type RankingOverview = {
  papersRanked: number;
  nickname: string | null;
  participate: boolean;
  withdrawn: boolean;
  best: RankingBestStanding | null;
};

export type RankingPage = {
  participation: RankingParticipation;
  filters: RankingFilters;
  recent: RankingRecent | null;
  overview: RankingOverview | null;
  papers: RankingPaperStanding[];
  board: RankingBoard | null;
};

export type RankingSummary = {
  participation: RankingParticipation;
  recent: RankingRecent | null;
  overview: RankingOverview | null;
  papers: RankingPaperStanding[];
};

export type RankingPeriod = "week" | "month" | "all";

export type RankingMovement =
  | { kind: "new" }
  | { kind: "unchanged" }
  | { kind: "up"; delta: number }
  | { kind: "down"; delta: number };

export type RankingDemoEntry = {
  id: string;
  displayName: string;
  score: number;
  periodKey: string;
  sortOrder: number;
};

export type RankingDisplayRow = {
  key: string;
  rank: number | null;
  displayName: string;
  points: number;
  isYou: boolean;
  isDemo: boolean;
  movement: RankingMovement;
};

export type RankingQuery = {
  subject: string;
  paper: string;
  cohort: string;
  page: number;
  period: RankingPeriod;
};
