/**
 * Display labels for admin_audit_logs.action. Stored records are never rewritten;
 * this only chooses how an action is shown.
 */

export const KNOWN_AUDIT_ACTIONS = [
  "create_subject",
  "update_subject",
  "activate_subject",
  "deactivate_subject",
  "create_topic",
  "update_topic",
  "activate_topic",
  "deactivate_topic",
  "create_question",
  "update_question",
  "publish_question",
  "archive_question",
  "draft_question",
  "delete_draft_question",
  "create_support_reply",
  "create_support_internal_note",
  "update_support_ticket",
  "create_admin_team",
  "create_admin_invitation",
  "revoke_admin_invitation",
  "accept_admin_invitation",
  "update_admin_permissions",
  "suspend_admin",
  "restore_admin",
  "change_admin_level",
  "bootstrap_admin_membership",
  "exclude_ranking_entry",
  "reinstate_ranking_entry",
  "redact_ranking_nickname",
  "restore_ranking_nickname",
  "stage_tutor_knowledge_original",
  "link_tutor_knowledge_original",
  "save_tutor_knowledge_draft",
  "approve_tutor_knowledge_version",
  "withdraw_tutor_knowledge_version",
  "save_tutor_workspace",
  "delete_tutor_original",
  "delete_tutor_draft_source",
  "replace_tutor_original",
  "convert_tutor_workspace",
] as const;
export type KnownAuditAction = (typeof KNOWN_AUDIT_ACTIONS)[number];

export type AuditActionArea = "content" | "support" | "team" | "other";

export function isKnownAuditAction(value: string): value is KnownAuditAction {
  return (KNOWN_AUDIT_ACTIONS as readonly string[]).includes(value);
}

/** "create_support_reply" -> "Create support reply"; used only for actions without a translation. */
export function humanizeAuditAction(action: string) {
  const words = action
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "";
}

export function auditActionArea(action: string, entityType = ""): AuditActionArea {
  const probe = `${action} ${entityType}`;
  if (/support|ticket/.test(probe)) return "support";
  if (/admin/.test(probe)) return "team";
  if (/subject|topic|question|tutor/.test(probe)) return "content";
  return "other";
}

/**
 * Resolves the label for an action: a translation key when one exists, otherwise a
 * humanised version of the identifier (or the generic label when it has no letters).
 */
export function auditActionLabel(
  action: string,
  translate: (key: `actions.${KnownAuditAction}` | "unknownAction") => string,
) {
  if (isKnownAuditAction(action)) return translate(`actions.${action}`);
  return humanizeAuditAction(action) || translate("unknownAction");
}

/** `admin.overview` activity labels; bridges KNOWN_AUDIT_ACTIONS to next-intl keys. */
export function overviewAuditActionLabel(
  action: string,
  tOverview: (key: `activity.actions.${KnownAuditAction}` | "activity.unknownAction") => string,
) {
  return auditActionLabel(action, (key) => tOverview(`activity.${key}`));
}
