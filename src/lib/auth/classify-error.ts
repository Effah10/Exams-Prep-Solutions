export const AUTH_FAILURE_KINDS = [
  "expired",
  "pkce",
  "rate_limit",
  "email_delivery",
  "config",
  "credentials",
  "unconfirmed",
  "invalid",
  "connection",
  "same_password",
  "password_policy",
  "unknown",
] as const;

export type AuthFailureKind = (typeof AUTH_FAILURE_KINDS)[number];

export function classifyAuthFailure(error?: {
  message?: string;
  code?: string;
} | null): AuthFailureKind {
  const code = error?.code?.toLowerCase() ?? "";
  const message = error?.message?.toLowerCase() ?? "";
  const blob = `${code} ${message}`;

  if (!blob.trim()) {
    return "unknown";
  }

  if (blob.includes("email_not_confirmed") || blob.includes("email not confirmed")) {
    return "unconfirmed";
  }

  if (blob.includes("invalid_credentials") || blob.includes("invalid login")) {
    return "credentials";
  }

  if (
    blob.includes("pkce") ||
    blob.includes("code verifier") ||
    blob.includes("code_verifier") ||
    blob.includes("both auth code and code verifier")
  ) {
    return "pkce";
  }

  if (
    blob.includes("rate limit") ||
    blob.includes("over_email_send_rate_limit") ||
    blob.includes("too many") ||
    code.includes("over_request")
  ) {
    return "rate_limit";
  }

  if (
    code === "email_address_not_authorized" ||
    code === "email_provider_disabled" ||
    blob.includes("error sending confirmation email") ||
    blob.includes("error sending recovery email") ||
    blob.includes("email delivery") ||
    blob.includes("smtp")
  ) {
    return "email_delivery";
  }

  if (code === "email_address_invalid") {
    return "invalid";
  }

  if (
    blob.includes("redirect_uri") ||
    blob.includes("redirect url") ||
    blob.includes("not allowed") ||
    blob.includes("invalid redirect") ||
    blob.includes("unsupported redirect") ||
    code === "signup_disabled"
  ) {
    return "config";
  }

  if (blob.includes("otp_expired") || blob.includes("token has expired") || blob.includes("otp_disabled")) {
    return "expired";
  }

  if (blob.includes("expired") && !blob.includes("password")) {
    return "expired";
  }

  if (blob.includes("access_denied") && blob.includes("otp")) {
    return "expired";
  }

  if (
    blob.includes("same_password") ||
    blob.includes("should be different from the old password") ||
    blob.includes("different from the old password") ||
    blob.includes("different from your current password")
  ) {
    return "same_password";
  }

  if (
    code === "weak_password" ||
    blob.includes("password should be at least") ||
    blob.includes("password is too short") ||
    blob.includes("password is known to be weak") ||
    blob.includes("cannot be longer than")
  ) {
    return "password_policy";
  }

  if (
    blob.includes("session_not_found") ||
    blob.includes("auth session missing") ||
    blob.includes("session expired") ||
    blob.includes("session from session_id claim")
  ) {
    return "expired";
  }

  if (blob.includes("user already registered") || blob.includes("already been registered")) {
    return "invalid";
  }

  if (
    blob.includes("failed to fetch") ||
    blob.includes("network") ||
    blob.includes("fetch failed") ||
    blob.includes("load failed") ||
    code === "auth_request_failed"
  ) {
    return "connection";
  }

  return "unknown";
}

export function authFailureUserMessage(kind: AuthFailureKind) {
  switch (kind) {
    case "unconfirmed":
      return "Please confirm your email before logging in. Check your inbox for the confirmation link.";
    case "credentials":
      return "Email or password is incorrect.";
    case "pkce":
      return "This email link must be opened on the same device and browser. Request a new link if it still does not work.";
    case "rate_limit":
      return "Too many attempts. Please wait a moment and try again.";
    case "email_delivery":
      return "Confirmation email delivery is not available for this address yet. Contact support if you need help accessing your account.";
    case "config":
      return "Sign-in could not be completed. Contact support if this continues.";
    case "expired":
      return "This email link has already been used or has expired. If your account is confirmed, log in below.";
    case "connection":
      return "We could not connect just now. Check your connection and try again.";
    case "same_password":
      return "This password cannot be used. Please choose another password.";
    case "password_policy":
      return "Choose a password that meets every requirement.";
    default:
      return "We could not complete that request. Check your details and try again.";
  }
}

export function passwordUpdateErrorCode(kind: AuthFailureKind) {
  switch (kind) {
    case "same_password":
      return "samePassword" as const;
    case "password_policy":
      return "passwordWeak" as const;
    case "expired":
      return "resetInvalid" as const;
    case "rate_limit":
      return "rate_limit" as const;
    case "connection":
      return "connection" as const;
    default:
      return "unknown" as const;
  }
}
