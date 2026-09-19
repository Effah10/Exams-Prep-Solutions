import type { UserRole } from "@/types";

import { adminRoutes, authRoutes } from "../constants/routes.ts";
import { isAdminLoginPath } from "./safe-redirect.ts";

export const RECOVERY_INTENT_COOKIE = "eps_recovery_intent";

export type RecoveryPortal = "student" | "admin";

export type RecoveryIntent = {
  portal: RecoveryPortal;
};

const SIGNUP_LINK_TYPES = new Set(["signup", "email", "invite", "magiclink", "email_change"]);

export function parseRecoveryPortal(value?: string | null): RecoveryPortal | null {
  if (value === "admin") {
    return "admin";
  }

  if (value === "student") {
    return "student";
  }

  return null;
}

export function parseRecoveryIntent(value?: string | null): RecoveryIntent | null {
  if (!value) {
    return null;
  }

  if (value === "1") {
    return { portal: "student" };
  }

  try {
    const parsed = JSON.parse(value) as { p?: unknown };
    const portal = parseRecoveryPortal(typeof parsed.p === "string" ? parsed.p : null);
    return portal ? { portal } : null;
  } catch {
    return null;
  }
}

export function serializeRecoveryIntent(portal: RecoveryPortal) {
  return JSON.stringify({ p: portal });
}

export function recoveryLoginPath(portal: RecoveryPortal) {
  return portal === "admin" ? adminRoutes.login : authRoutes.login;
}

export function recoveryForgotPath(portal: RecoveryPortal, error?: string) {
  const url = new URL(authRoutes.forgotPassword, "http://localhost");

  if (portal === "admin") {
    url.searchParams.set("from", "admin");
  }

  if (error) {
    url.searchParams.set("error", error);
  }

  return `${url.pathname}${url.search}`;
}

export function recoveryCallbackUrl(appUrl: string, portal: RecoveryPortal) {
  const url = new URL(authRoutes.callback, appUrl);
  url.searchParams.set("type", "recovery");

  if (portal === "admin") {
    url.searchParams.set("from", "admin");
  }

  return url.toString();
}

export function isRecoveryEmailLink(input: {
  type?: string | null;
  next?: string | null;
  hasIntent: boolean;
}) {
  const type = input.type?.trim() ?? "";

  if (type === "recovery") {
    return true;
  }

  if (SIGNUP_LINK_TYPES.has(type)) {
    return false;
  }

  if (input.next === authRoutes.resetPassword) {
    return true;
  }

  return input.hasIntent;
}

export function canResetPassword(input: {
  hasIntent: boolean;
  hasUser: boolean;
  query?: Record<string, string | undefined> | null;
}) {
  void input.query;
  return input.hasIntent && input.hasUser;
}

export function recoveryReturnLoginPath(input: {
  role?: UserRole | null;
  appearancePortal: RecoveryPortal;
}) {
  if (input.role === "admin") {
    return adminRoutes.login;
  }

  if (input.role === "student") {
    return authRoutes.login;
  }

  return recoveryLoginPath(input.appearancePortal);
}

export function isRecoveryUtilityPath(pathname: string) {
  return (
    pathname === authRoutes.forgotPassword ||
    pathname.startsWith(`${authRoutes.forgotPassword}/`) ||
    pathname === authRoutes.resetPassword ||
    pathname.startsWith(`${authRoutes.resetPassword}/`) ||
    pathname.startsWith("/auth/")
  );
}

export function recoverySessionRedirect(pathname: string, hasRecoverySession: boolean) {
  if (!hasRecoverySession || isRecoveryUtilityPath(pathname)) {
    return null;
  }

  if (pathname.startsWith("/student") || (pathname.startsWith("/admin") && !isAdminLoginPath(pathname))) {
    return authRoutes.resetPassword;
  }

  return null;
}
