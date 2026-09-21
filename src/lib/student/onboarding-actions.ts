"use server";

import { upsertStudentOnboarding, type OnboardingPatch } from "@/lib/student/onboarding-queries";
import { DASHBOARD_TOUR_VERSION } from "@/lib/student/tours/dashboard-tour";

export async function markDashboardInvitationSeenAction(userId: string) {
  const now = new Date().toISOString();
  return upsertStudentOnboarding(userId, {
    invitationSeenAt: now,
    dashboardTourVersion: DASHBOARD_TOUR_VERSION,
  });
}

export async function markDashboardTourStartedAction(userId: string) {
  const now = new Date().toISOString();
  return upsertStudentOnboarding(userId, {
    invitationSeenAt: now,
    tourStartedAt: now,
    dashboardTourVersion: DASHBOARD_TOUR_VERSION,
  });
}

export async function markDashboardTourCompletedAction(userId: string) {
  const now = new Date().toISOString();
  return upsertStudentOnboarding(userId, {
    invitationSeenAt: now,
    tourCompletedAt: now,
    dashboardTourVersion: DASHBOARD_TOUR_VERSION,
  });
}

export async function markDashboardTourDismissedAction(userId: string) {
  const now = new Date().toISOString();
  return upsertStudentOnboarding(userId, {
    invitationSeenAt: now,
    tourDismissedAt: now,
    dashboardTourVersion: DASHBOARD_TOUR_VERSION,
  });
}

export async function patchDashboardOnboardingAction(userId: string, patch: OnboardingPatch) {
  return upsertStudentOnboarding(userId, {
    ...patch,
    dashboardTourVersion: patch.dashboardTourVersion ?? DASHBOARD_TOUR_VERSION,
  });
}
