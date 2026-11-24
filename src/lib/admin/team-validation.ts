import { z } from "zod";

import { passwordSchema } from "../validators/auth.ts";
import { ADMIN_PERMISSIONS, normalizePermissions, type AdminPermission } from "./permissions.ts";

/** Error codes raised by migration 018 that the Team UI explains to the user. */
export const TEAM_ERROR_CODES = [
  "not_authorized",
  "exceeds_delegation",
  "permission_dependency",
  "permission_not_allowed_for_level",
  "permission_not_delegable",
  "delegable_not_granted",
  "unknown_permission",
  "target_not_allowed",
  "cannot_modify_self",
  "concurrent_modification",
  "last_super_admin",
  "invalid_team",
  "invalid_team_name",
  "team_exists",
  "invalid_manager",
  "team_not_allowed",
  "level_not_allowed",
  "invalid_email",
  "invalid_name",
  "email_registered_student",
  "email_registered",
  "invitation_pending",
  "invitation_used",
  "invitation_revoked",
  "invitation_expired",
  "invitation_not_found",
  "email_mismatch",
  "account_not_eligible",
  "inviter_not_authorized",
  "not_found",
] as const;
export type TeamErrorCode =
  | (typeof TEAM_ERROR_CODES)[number]
  | "delivery_unavailable"
  | "delivery_failed"
  | "unknown";

/** Maps a Postgres/PostgREST error message to a known code; never echoes raw database text. */
export function teamErrorCode(error: { message?: string | null } | null | undefined): TeamErrorCode {
  const message = (error?.message ?? "").trim();
  return (TEAM_ERROR_CODES as readonly string[]).includes(message) ? (message as TeamErrorCode) : "unknown";
}

const uuid = z.string().uuid();
const permissionList = z
  .array(z.string())
  .max(ADMIN_PERMISSIONS.length * 2)
  .transform((values, ctx): AdminPermission[] => {
    const normalized = normalizePermissions(values);
    if (normalized.length !== new Set(values).size) {
      ctx.addIssue({ code: "custom", message: "unknown_permission" });
      return z.NEVER;
    }
    return normalized;
  });

export const inviteSchema = z
  .object({
    email: z.string().trim().toLowerCase().email("invalid_email").max(254, "invalid_email"),
    fullName: z.string().trim().min(2, "invalid_name").max(120, "invalid_name"),
    level: z.enum(["client_admin", "sub_admin"], { message: "level_not_allowed" }),
    teamId: z.union([uuid, z.literal("")]).optional(),
    newTeamName: z.string().trim().max(80, "invalid_team_name").optional(),
    managerId: z.union([uuid, z.literal("")]).optional(),
    permissions: permissionList,
    delegable: permissionList,
  })
  .transform((value) => ({
    ...value,
    teamId: value.teamId ? value.teamId : null,
    managerId: value.managerId ? value.managerId : null,
    newTeamName: value.newTeamName ? value.newTeamName : null,
  }));
export type InviteInput = z.infer<typeof inviteSchema>;

export const accessUpdateSchema = z.object({
  userId: uuid,
  permissions: permissionList,
  delegable: permissionList,
  expectedUpdatedAt: z.string().min(10).max(40),
});

export const statusUpdateSchema = z.object({
  userId: uuid,
  status: z.enum(["active", "suspended"]),
  expectedUpdatedAt: z.string().min(10).max(40),
});

export const revokeSchema = z.object({ invitationId: uuid });

export const acceptInviteSchema = z
  .object({
    token: z.string().regex(/^[A-Za-z0-9_-]{43}$/, "invitation_not_found"),
    password: passwordSchema,
    confirmPassword: z.string().min(1, "confirmPassword"),
  })
  .refine((value) => value.password === value.confirmPassword, {
    path: ["confirmPassword"],
    message: "passwordMismatch",
  });
