/** Dashboard guided tour definition version. Bumps do not auto-reopen the tour. */
export const DASHBOARD_TOUR_VERSION = "dashboard-v1";

export const DASHBOARD_TOUR_TARGET = {
  studyAction: "study-action",
  subjects: "subjects",
  summary: "summary",
  activity: "activity",
  themeLanguage: "theme-language",
  profileMenu: "profile-menu",
  help: "help",
} as const;

export type DashboardTourTargetId =
  (typeof DASHBOARD_TOUR_TARGET)[keyof typeof DASHBOARD_TOUR_TARGET];

export type DashboardTourStepId =
  | "studyAction"
  | "subjects"
  | "summary"
  | "activity"
  | "themeLanguage"
  | "profileMenu"
  | "help";

export type StudyActionKind = "explore" | "resume";

export type DashboardTourStepDef = {
  id: DashboardTourStepId;
  target: DashboardTourTargetId;
  /** Translation key under student.tutorial.steps.* */
  copyKey: DashboardTourStepId;
};

/** Ordered tour steps. Rendering filters to targets present in the DOM. */
export const DASHBOARD_TOUR_STEPS: readonly DashboardTourStepDef[] = [
  { id: "studyAction", target: DASHBOARD_TOUR_TARGET.studyAction, copyKey: "studyAction" },
  { id: "subjects", target: DASHBOARD_TOUR_TARGET.subjects, copyKey: "subjects" },
  { id: "summary", target: DASHBOARD_TOUR_TARGET.summary, copyKey: "summary" },
  { id: "activity", target: DASHBOARD_TOUR_TARGET.activity, copyKey: "activity" },
  { id: "themeLanguage", target: DASHBOARD_TOUR_TARGET.themeLanguage, copyKey: "themeLanguage" },
  { id: "profileMenu", target: DASHBOARD_TOUR_TARGET.profileMenu, copyKey: "profileMenu" },
  { id: "help", target: DASHBOARD_TOUR_TARGET.help, copyKey: "help" },
] as const;

export type StudentOnboardingRecord = {
  userId: string;
  dashboardTourVersion: string;
  invitationSeenAt: string | null;
  tourStartedAt: string | null;
  tourCompletedAt: string | null;
  tourDismissedAt: string | null;
};

export type OnboardingTerminalState = "completed" | "dismissed" | null;

export function onboardingTerminalState(
  record: Pick<StudentOnboardingRecord, "tourCompletedAt" | "tourDismissedAt"> | null,
): OnboardingTerminalState {
  if (!record) {
    return null;
  }
  if (record.tourCompletedAt) {
    return "completed";
  }
  if (record.tourDismissedAt) {
    return "dismissed";
  }
  return null;
}

/**
 * Automatic invitation once for students who have never seen, completed, or dismissed it.
 * Existing students with no row also receive the invitation once.
 * Tour version changes alone do not force another invitation.
 */
export function shouldShowAutomaticInvitation(
  record: StudentOnboardingRecord | null,
): boolean {
  if (!record) {
    return true;
  }
  if (record.invitationSeenAt || record.tourCompletedAt || record.tourDismissedAt) {
    return false;
  }
  return true;
}

export function mergeOnboardingPreferRemote(
  remote: StudentOnboardingRecord | null,
  local: StudentOnboardingRecord | null,
): StudentOnboardingRecord | null {
  if (!remote) {
    return local;
  }
  if (!local) {
    return remote;
  }

  const pickLater = (a: string | null, b: string | null) => {
    if (!a) {
      return b;
    }
    if (!b) {
      return a;
    }
    return a > b ? a : b;
  };

  return {
    userId: remote.userId,
    dashboardTourVersion: remote.dashboardTourVersion || local.dashboardTourVersion,
    invitationSeenAt: pickLater(remote.invitationSeenAt, local.invitationSeenAt),
    tourStartedAt: pickLater(remote.tourStartedAt, local.tourStartedAt),
    tourCompletedAt: pickLater(remote.tourCompletedAt, local.tourCompletedAt),
    tourDismissedAt: pickLater(remote.tourDismissedAt, local.tourDismissedAt),
  };
}

export function emptyOnboardingRecord(userId: string): StudentOnboardingRecord {
  return {
    userId,
    dashboardTourVersion: DASHBOARD_TOUR_VERSION,
    invitationSeenAt: null,
    tourStartedAt: null,
    tourCompletedAt: null,
    tourDismissedAt: null,
  };
}

export function tourTargetSelector(target: DashboardTourTargetId) {
  return `[data-tour="${target}"]`;
}
