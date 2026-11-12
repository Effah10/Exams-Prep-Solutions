import type { UserRole } from "@/types";

import { adminRoutes, authRoutes } from "../constants/routes.ts";
import { isAdminLoginPath } from "./safe-redirect.ts";

export const RECOVERY_INTENT_COOKIE = "eps_recovery_intent";
export const PASSWORD_UPDATED_COOKIE = "eps_password_updated";
export const PASSWORD_UPDATED_MAX_AGE_SECONDS = 120;
export const PASSWORD_UPDATED_PATH = "/auth/password-updated";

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

/** Where a confirmed update goes after the completion cookie is cleared. The notice is display-only. */
export function passwordUpdatedLoginDestination(portal: RecoveryPortal | null) {
  if (!portal) return authRoutes.login;
  return `${recoveryLoginPath(portal)}?notice=passwordUpdated`;
}

/**
 * Absolute origin for post-reset redirects behind reverse proxies.
 * Uses the configured public app URL only — never request.url / Host / X-Forwarded-*.
 * Returns null when the configured URL is missing or is an internal listen address.
 */
export function passwordUpdatedRedirectOrigin(configuredAppUrl: string | undefined | null): string | null {
  if (!configuredAppUrl) return null;
  try {
    const url = new URL(configuredAppUrl);
    const host = url.hostname.toLowerCase();
    if (host === "0.0.0.0" || host === "::" || host === "[::]") return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Prefer a trusted absolute login URL; otherwise a same-origin relative Location. */
export function passwordUpdatedRedirectLocation(
  portal: RecoveryPortal | null,
  configuredAppUrl: string | undefined | null,
): string {
  return trustedAppRedirectLocation(passwordUpdatedLoginDestination(portal), configuredAppUrl);
}

/**
 * Absolute Location from NEXT_PUBLIC_APP_URL when safe; otherwise a relative path
 * so Hostinger/proxy internal hosts (0.0.0.0) never become the browser target.
 */
export function trustedAppRedirectLocation(
  pathWithSearch: string,
  configuredAppUrl: string | undefined | null,
): string {
  const path = pathWithSearch.startsWith("/") ? pathWithSearch : `/${pathWithSearch}`;
  const origin = passwordUpdatedRedirectOrigin(configuredAppUrl);
  return origin ? new URL(path, `${origin}/`).href : path;
}

/** Loopback hosts used for local Next + local Supabase. Production never serves these. */
export function isLoopbackHostname(hostname: string | null | undefined): boolean {
  const host = (hostname ?? "").toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1";
}

/**
 * Anonymous middleware login redirects: stay on the loopback origin when the request
 * already is local, even if NEXT_PUBLIC_APP_URL still points at a hosted preview.
 * Production (non-loopback) keeps absolute APP_URL behaviour for Hostinger/proxies.
 */
export function middlewareLoginRedirectLocation(
  pathWithSearch: string,
  configuredAppUrl: string | undefined | null,
  requestHostname: string | null | undefined,
): string {
  const path = pathWithSearch.startsWith("/") ? pathWithSearch : `/${pathWithSearch}`;
  if (isLoopbackHostname(requestHostname)) return path;
  return trustedAppRedirectLocation(path, configuredAppUrl);
}

/** The completion cookie is a two-minute notice. It is not a session. */
export function passwordUpdatedCookieOptions(nodeEnv: string | undefined = process.env.NODE_ENV) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    maxAge: PASSWORD_UPDATED_MAX_AGE_SECONDS,
    secure: nodeEnv === "production",
  };
}

/** A code, token, or error on the address is a different recovery attempt. */
export function hasFreshRecoveryLink(query?: Record<string, string | undefined> | null) {
  if (!query) return false;
  return Boolean(query.code || query.token_hash || query.error || query.error_code || query.type);
}

/**
 * A confirmed update stays visible after its own session is cleared.
 * Success (completion cookie set only after updateUser succeeds) takes precedence
 * over a consumed recovery link still hanging on the address bar.
 * An open recovery session still shows the form instead of that success.
 */
export function resetPasswordView(input: { passwordUpdated: boolean; allowed: boolean; freshLink?: boolean }) {
  void input.freshLink;
  if (input.allowed) return "form" as const;
  if (input.passwordUpdated) return "updated" as const;
  return "missing" as const;
}

/** Login stays put after a confirmed update. An open recovery session still returns to the reset form. */
export function recoveryLoginBounce(input: { hasRecoveryUser: boolean; passwordUpdated: boolean }) {
  if (input.passwordUpdated || !input.hasRecoveryUser) return null;
  return authRoutes.resetPassword;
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
