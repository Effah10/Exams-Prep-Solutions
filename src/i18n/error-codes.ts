const ERROR_CODES = [
  "unknown",
  "formInvalid",
  "loginInvalid",
  "forgotEmail",
  "sessionFailed",
  "profileMissing",
  "inactive",
  "registerProfileMissing",
  "adminOnly",
  "portalMismatch",
  "portalMismatchStudent",
  "portalMismatchAdmin",
  "resetInvalid",
  "profileUpdateFailed",
  "permission",
  "subjectDuplicate",
  "subjectSave",
  "topicDuplicate",
  "topicSave",
  "questionSave",
  "unconfirmed",
  "credentials",
  "pkce",
  "rate_limit",
  "config",
  "expired",
  "connection",
  "invalid",
  "auth",
  "confirmed",
  "link_used",
  "resetSent",
  "passwordUpdated",
  "profileUpdated",
  "avatarUpdated",
  "avatarRemoved",
  "avatar_required",
  "avatar_too_large",
  "avatar_invalid",
  "avatar_unsupported",
  "avatar_upload_failed",
  "avatar_save_failed",
  "avatar_unavailable",
  "contactUnavailable",
] as const;

export type ErrorMessageCode = (typeof ERROR_CODES)[number];

const known = new Set<string>(ERROR_CODES);

export function isErrorMessageCode(value: string | undefined): value is ErrorMessageCode {
  return Boolean(value && known.has(value));
}
