import { isKnownAdminRoute } from "../admin/navigation.ts";
import { adminRoutes, authRoutes, studentRoutes } from "../constants/routes.ts";
import type { UserRole } from "@/types";

const fallbackByRole: Record<UserRole, string> = {
  student: studentRoutes.dashboard,
  admin: adminRoutes.dashboard,
};

export function isAdminLoginPath(pathname: string) {
  return pathname === adminRoutes.login || pathname.startsWith(`${adminRoutes.login}/`);
}

/** Invitation acceptance must work before the invitee has an account. */
export function isAdminInvitePath(pathname: string) {
  return pathname === adminRoutes.invite || pathname.startsWith(`${adminRoutes.invite}/`);
}

export function getAnonymousLoginPath(pathname: string) {
  if (isAdminLoginPath(pathname) || isAdminInvitePath(pathname)) {
    return null;
  }

  if (pathname.startsWith("/admin")) {
    return adminRoutes.login;
  }

  if (pathname.startsWith("/student")) {
    return authRoutes.login;
  }

  return null;
}

function isAuthUtilityPath(value: string) {
  return (
    value === authRoutes.login ||
    value.startsWith(`${authRoutes.login}?`) ||
    value.startsWith(`${authRoutes.login}/`) ||
    isAdminLoginPath(value) ||
    isAdminInvitePath(value) ||
    value.startsWith(authRoutes.register) ||
    value.startsWith(authRoutes.forgotPassword) ||
    value.startsWith(authRoutes.resetPassword) ||
    value.startsWith("/auth/")
  );
}

export function getSafeRedirectPath(value: string | null | undefined, fallback: string) {
  if (!value) {
    return fallback;
  }

  let decoded = value;

  try {
    decoded = decodeURIComponent(value);
  } catch {
    return fallback;
  }

  const queryIndex = decoded.indexOf("?");
  const pathname = (queryIndex >= 0 ? decoded.slice(0, queryIndex) : decoded).split("#")[0] ?? "";
  const query = queryIndex >= 0 ? (decoded.slice(queryIndex + 1).split("#")[0] ?? "") : "";

  if (
    !pathname.startsWith("/") ||
    pathname.startsWith("//") ||
    pathname.includes("\\") ||
    pathname.includes("://") ||
    pathname.includes("@")
  ) {
    return fallback;
  }

  if (isAuthUtilityPath(pathname)) {
    return fallback;
  }

  if (!pathname.startsWith("/student") && !pathname.startsWith("/admin")) {
    return fallback;
  }

  if (pathname.startsWith("/student") && query && /^[A-Za-z0-9._~=&%-]+$/.test(query)) {
    return `${pathname}?${query}`;
  }

  return pathname;
}

export function getPostAuthPath(role: UserRole, next?: string | null) {
  const fallback = fallbackByRole[role];
  const safeNext = getSafeRedirectPath(next, fallback);

  if (role === "admin") {
    return isKnownAdminRoute(safeNext) ? safeNext : fallback;
  }

  return safeNext.startsWith("/admin") ? fallback : safeNext;
}
