import "server-only";

import { cache } from "react";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  DASHBOARD_TOUR_VERSION,
  emptyOnboardingRecord,
  type StudentOnboardingRecord,
} from "@/lib/student/tours/dashboard-tour";

type OnboardingRow = {
  user_id: string;
  dashboard_tour_version: string;
  invitation_seen_at: string | null;
  tour_started_at: string | null;
  tour_completed_at: string | null;
  tour_dismissed_at: string | null;
};

function mapRow(row: OnboardingRow): StudentOnboardingRecord {
  return {
    userId: row.user_id,
    dashboardTourVersion: row.dashboard_tour_version || DASHBOARD_TOUR_VERSION,
    invitationSeenAt: row.invitation_seen_at,
    tourStartedAt: row.tour_started_at,
    tourCompletedAt: row.tour_completed_at,
    tourDismissedAt: row.tour_dismissed_at,
  };
}

/**
 * Loads onboarding for the authenticated student. Returns null when missing or on failure
 * so the dashboard can still render and fall back to local storage.
 * Per-request cache — never share across users.
 */
export const loadStudentOnboarding = cache(async (userId: string): Promise<StudentOnboardingRecord | null> => {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("student_onboarding")
      .select(
        "user_id, dashboard_tour_version, invitation_seen_at, tour_started_at, tour_completed_at, tour_dismissed_at",
      )
      .eq("user_id", userId)
      .maybeSingle();

    if (error) {
      return null;
    }

    if (!data) {
      return emptyOnboardingRecord(userId);
    }

    return mapRow(data as OnboardingRow);
  } catch {
    return null;
  }
});

export type OnboardingPatch = {
  invitationSeenAt?: string | null;
  tourStartedAt?: string | null;
  tourCompletedAt?: string | null;
  tourDismissedAt?: string | null;
  dashboardTourVersion?: string;
};

export async function upsertStudentOnboarding(
  userId: string,
  patch: OnboardingPatch,
): Promise<{ ok: true; record: StudentOnboardingRecord } | { ok: false; code: string }> {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user || user.id !== userId) {
      return { ok: false, code: "unauthorized" };
    }

    const existing = await loadStudentOnboarding(userId);
    const base = existing ?? emptyOnboardingRecord(userId);
    const next: StudentOnboardingRecord = {
      userId,
      dashboardTourVersion: patch.dashboardTourVersion ?? base.dashboardTourVersion,
      invitationSeenAt:
        patch.invitationSeenAt !== undefined ? patch.invitationSeenAt : base.invitationSeenAt,
      tourStartedAt: patch.tourStartedAt !== undefined ? patch.tourStartedAt : base.tourStartedAt,
      tourCompletedAt:
        patch.tourCompletedAt !== undefined ? patch.tourCompletedAt : base.tourCompletedAt,
      tourDismissedAt:
        patch.tourDismissedAt !== undefined ? patch.tourDismissedAt : base.tourDismissedAt,
    };

    const { data, error } = await supabase
      .from("student_onboarding")
      .upsert(
        {
          user_id: next.userId,
          dashboard_tour_version: next.dashboardTourVersion,
          invitation_seen_at: next.invitationSeenAt,
          tour_started_at: next.tourStartedAt,
          tour_completed_at: next.tourCompletedAt,
          tour_dismissed_at: next.tourDismissedAt,
        },
        { onConflict: "user_id" },
      )
      .select(
        "user_id, dashboard_tour_version, invitation_seen_at, tour_started_at, tour_completed_at, tour_dismissed_at",
      )
      .single();

    if (error || !data) {
      return { ok: false, code: error?.code ?? "onboarding_upsert_failed" };
    }

    return { ok: true, record: mapRow(data as OnboardingRow) };
  } catch {
    return { ok: false, code: "onboarding_upsert_failed" };
  }
}
