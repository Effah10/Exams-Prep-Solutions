import { classifyAuthFailure } from "./classify-error.ts";
import { recoveryForgotPath, type RecoveryPortal } from "./recovery.ts";

export const AUTH_ERROR_CODES = [
  "expired",
  "invalid",
  "inactive",
  "auth",
  "pkce",
  "rate_limit",
  "email_delivery",
  "config",
  "connection",
] as const;
export const AUTH_NOTICE_CODES = ["confirmed", "link_used", "passwordUpdated"] as const;

export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[number];
export type AuthNoticeCode = (typeof AUTH_NOTICE_CODES)[number];

const knownErrors = new Set<string>(AUTH_ERROR_CODES);
const knownNotices = new Set<string>(AUTH_NOTICE_CODES);

export function normalizeAuthError(
  error?: string | null,
  errorCode?: string | null,
  description?: string | null,
): AuthErrorCode | undefined {
  const blob = [error, errorCode, description]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  if (!blob) {
    return undefined;
  }

  if (knownErrors.has(blob)) {
    return blob as AuthErrorCode;
  }

  const kind = classifyAuthFailure({
    code: errorCode ?? error ?? undefined,
    message: description ?? error ?? undefined,
  });

  switch (kind) {
    case "expired":
      return "expired";
    case "pkce":
      return "pkce";
    case "rate_limit":
      return "rate_limit";
    case "email_delivery":
      return "email_delivery";
    case "config":
      return "config";
    case "connection":
      return "connection";
    case "unconfirmed":
    case "credentials":
    case "invalid":
      return "invalid";
    default:
      return "invalid";
  }
}

export function hasDirtyAuthParams(params: {
  error?: string;
  error_code?: string;
  error_description?: string;
}) {
  return Boolean(
    params.error_code ||
      params.error_description ||
      (params.error && !knownErrors.has(params.error)),
  );
}

export function normalizeAuthNotice(value?: string | null): AuthNoticeCode | undefined {
  if (value && knownNotices.has(value)) {
    return value as AuthNoticeCode;
  }

  return undefined;
}

export function authErrorMessage(code?: AuthErrorCode) {
  switch (code) {
    case "inactive":
      return "This account is inactive. Contact support if you need it restored.";
    case "pkce":
      return "This email link must be opened on the same device and browser. Request a new link if it still does not work.";
    case "rate_limit":
      return "Too many attempts. Please wait a moment and try again.";
    case "email_delivery":
      return "Email delivery is not available for this address yet. Contact support if you need help accessing your account.";
    case "config":
      return "Sign-in could not be completed. Contact support if this continues.";
    case "connection":
      return "We could not connect just now. Check your connection and try again.";
    case "expired":
    case "invalid":
    case "auth":
      return "This reset link has already been used or has expired. Request a new one below.";
    default:
      return undefined;
  }
}

export function authNoticeMessage(code?: AuthNoticeCode | AuthErrorCode) {
  switch (code) {
    case "confirmed":
      return "Your email is confirmed. Log in with your password to open your account.";
    case "link_used":
    case "expired":
    case "invalid":
    case "auth":
      return "This email link has already been used or has expired. If your account is confirmed, log in below.";
    case "pkce":
    case "rate_limit":
    case "email_delivery":
    case "config":
    case "connection":
      return authErrorMessage(code);
    default:
      return undefined;
  }
}

export function noticeFromAuthError(code?: AuthErrorCode): AuthNoticeCode | undefined {
  if (code === "expired" || code === "invalid" || code === "auth") {
    return "link_used";
  }

  return undefined;
}

export function withAuthError(path: string, code?: AuthErrorCode) {
  if (!code) {
    return path;
  }

  const notice = noticeFromAuthError(code);

  if (notice) {
    return withAuthNotice(path, notice);
  }

  const url = new URL(path, "http://localhost");
  url.search = "";
  url.searchParams.set("error", code);
  return `${url.pathname}${url.search}`;
}

export function withAuthNotice(path: string, code: AuthNoticeCode) {
  const url = new URL(path, "http://localhost");
  url.search = "";
  url.searchParams.set("notice", code);
  return `${url.pathname}${url.search}`;
}

export function recoveryErrorPath(code: AuthErrorCode = "expired", portal: RecoveryPortal = "student") {
  return recoveryForgotPath(portal, code === "inactive" ? "invalid" : code);
}
