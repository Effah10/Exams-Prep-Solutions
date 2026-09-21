import type { StudentOnboardingRecord } from "@/lib/student/tours/dashboard-tour";
import { DASHBOARD_TOUR_VERSION, emptyOnboardingRecord } from "@/lib/student/tours/dashboard-tour";

const STORAGE_PREFIX = "eps-onboarding:";

function storageKey(userId: string) {
  return `${STORAGE_PREFIX}${userId}:dashboard-tour`;
}

function isRecord(value: unknown): value is StudentOnboardingRecord {
  if (!value || typeof value !== "object") {
    return false;
  }
  const row = value as Record<string, unknown>;
  return typeof row.userId === "string" && typeof row.dashboardTourVersion === "string";
}

export function readLocalOnboarding(userId: string): StudentOnboardingRecord | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.userId !== userId) {
      return null;
    }
    return {
      userId: parsed.userId,
      dashboardTourVersion: parsed.dashboardTourVersion || DASHBOARD_TOUR_VERSION,
      invitationSeenAt: typeof parsed.invitationSeenAt === "string" ? parsed.invitationSeenAt : null,
      tourStartedAt: typeof parsed.tourStartedAt === "string" ? parsed.tourStartedAt : null,
      tourCompletedAt: typeof parsed.tourCompletedAt === "string" ? parsed.tourCompletedAt : null,
      tourDismissedAt: typeof parsed.tourDismissedAt === "string" ? parsed.tourDismissedAt : null,
    };
  } catch {
    return null;
  }
}

export function writeLocalOnboarding(record: StudentOnboardingRecord): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.setItem(storageKey(record.userId), JSON.stringify(record));
  } catch {
    // Storage may be unavailable; persistence failure must not block the dashboard.
  }
}

export function patchLocalOnboarding(
  userId: string,
  patch: Partial<Omit<StudentOnboardingRecord, "userId">>,
): StudentOnboardingRecord {
  const current = readLocalOnboarding(userId) ?? emptyOnboardingRecord(userId);
  const next: StudentOnboardingRecord = {
    ...current,
    ...patch,
    userId,
    dashboardTourVersion: patch.dashboardTourVersion ?? current.dashboardTourVersion,
  };
  writeLocalOnboarding(next);
  return next;
}
