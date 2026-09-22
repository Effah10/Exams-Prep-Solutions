import { LOCALE_COOKIE } from "../../i18n/config.ts";
import type { AuthProfile } from "./types.ts";
import { adminRoutes, authRoutes } from "../constants/routes.ts";
import type { UserRole } from "@/types";

type ProfileLookup =
  | { status: "found"; profile: AuthProfile }
  | { status: "missing" }
  | { status: "error"; code: string };

export const PORTAL_ROLES = {
  student: "student",
  admin: "admin",
} as const satisfies Record<UserRole, UserRole>;

export type LoginVisitorState = "form" | "redirect" | "mismatch";

export type PortalLoginDecision =
  | { status: "ok"; role: UserRole }
  | {
      status: "reject";
      error: "credentials" | "sessionFailed" | "profileMissing" | "inactive" | "portalMismatch";
      commitSession: false;
    };

export type StagedCookie = {
  name: string;
  value: string;
};

export const PROFILE_SELF_UPDATE_FIELDS = [
  "full_name",
  "phone",
  "country_code",
  "candidate_type",
  "school_name",
  "avatar_path",
] as const;

export function loginVisitorState(
  portal: UserRole,
  session: { role: UserRole; isActive: boolean } | null | undefined,
): LoginVisitorState {
  if (!session?.isActive) {
    return "form";
  }

  return session.role === portal ? "redirect" : "mismatch";
}

export function decidePortalLogin(input: {
  expectedRole: UserRole;
  credentialError: boolean;
  userId: string | null;
  lookup: ProfileLookup | null;
}): PortalLoginDecision {
  if (input.credentialError) {
    return { status: "reject", error: "credentials", commitSession: false };
  }

  if (!input.userId) {
    return { status: "reject", error: "sessionFailed", commitSession: false };
  }

  if (!input.lookup || input.lookup.status === "missing") {
    return { status: "reject", error: "profileMissing", commitSession: false };
  }

  if (input.lookup.status === "error") {
    return { status: "reject", error: "profileMissing", commitSession: false };
  }

  if (!input.lookup.profile.isActive) {
    return { status: "reject", error: "inactive", commitSession: false };
  }

  if (input.lookup.profile.role !== input.expectedRole) {
    return { status: "reject", error: "portalMismatch", commitSession: false };
  }

  return { status: "ok", role: input.lookup.profile.role };
}

export function cookiesToCommit(staged: StagedCookie[], localeCookie = LOCALE_COOKIE) {
  return staged.filter((cookie) => cookie.name !== localeCookie);
}

export function portalMismatchMessageCode(expectedRole: UserRole) {
  return expectedRole === "admin" ? "portalMismatchAdmin" : "portalMismatchStudent";
}

export function portalLoginPath(value: string | null | undefined) {
  return value === adminRoutes.login ? adminRoutes.login : authRoutes.login;
}

export function isRecoveryFromAdmin(value: string | null | undefined) {
  return value === "admin";
}

export function studentSignupMetadata(input: {
  fullName: string;
  phone: string;
  countryCode: string;
  candidateType: string;
  schoolName?: string;
}) {
  return {
    full_name: input.fullName,
    phone: input.phone,
    country_code: input.countryCode,
    candidate_type: input.candidateType,
    school_name: input.candidateType === "school" ? input.schoolName ?? null : null,
  };
}

export function evaluateAdminAccess(
  auth: { profile: { role: UserRole; isActive: boolean } } | null,
): "unauthenticated" | "inactive" | "denied" | "ok" {
  if (!auth) {
    return "unauthenticated";
  }

  if (!auth.profile.isActive) {
    return "inactive";
  }

  return auth.profile.role === "admin" ? "ok" : "denied";
}
