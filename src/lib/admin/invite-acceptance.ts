import { teamErrorCode, type TeamErrorCode } from "./team-validation.ts";

/**
 * Side effects of accepting an invitation, injected so the retry and cleanup
 * rules can be tested without Supabase. Every call is scoped to one invitation.
 */
export type AcceptanceDeps = {
  /** Creates the invitee's auth account stamped with the invitation id. */
  createAccount(): Promise<{ userId: string } | { error: "email_exists" | "failed"; code?: string }>;
  /** The stamped account for this invitation while it is still unbound and unused. */
  findRecoverableAccount(): Promise<{ ok: true; userId: string | null } | { ok: false }>;
  setPassword(userId: string): Promise<boolean>;
  acceptInvitation(userId: string): Promise<{ ok: true } | { ok: false; error: { message?: string | null } }>;
  /** Who the invitation is recorded as accepted by, if anyone. */
  acceptedBy(): Promise<string | null>;
  deleteAccount(userId: string): Promise<void>;
  log(event: string, code: string): void;
};

export type AcceptanceOutcome = { ok: true; userId: string } | { ok: false; error: TeamErrorCode };

/** Invitation errors after which this invitation can never be accepted. */
export const TERMINAL_ACCEPT_ERRORS: ReadonlySet<TeamErrorCode> = new Set<TeamErrorCode>([
  "invitation_used",
  "invitation_revoked",
  "invitation_expired",
  "invitation_not_found",
  "inviter_not_authorized",
  "invalid_team",
  "invalid_manager",
]);

export async function completeInvitationAcceptance(deps: AcceptanceDeps): Promise<AcceptanceOutcome> {
  let userId: string;
  const created = await deps.createAccount();

  if ("userId" in created) {
    userId = created.userId;
  } else if (created.error === "email_exists") {
    // A previous attempt may have stopped after creating the account.
    const recovered = await deps.findRecoverableAccount();
    if (!recovered.ok) return { ok: false, error: "unknown" };
    if (!recovered.userId) {
      deps.log("admin_invite_account_failed", "email_exists");
      return { ok: false, error: "email_registered" };
    }
    if (!(await deps.setPassword(recovered.userId))) {
      deps.log("admin_invite_account_failed", "update_failed");
      return { ok: false, error: "unknown" };
    }
    userId = recovered.userId;
  } else {
    deps.log("admin_invite_account_failed", created.code ?? "no_user");
    return { ok: false, error: "unknown" };
  }

  const accepted = await deps.acceptInvitation(userId);
  if (accepted.ok) return { ok: true, userId };

  // The acceptance may have committed before its response was lost.
  if ((await deps.acceptedBy()) === userId) return { ok: true, userId };

  const code = teamErrorCode(accepted.error);
  if (TERMINAL_ACCEPT_ERRORS.has(code)) {
    const current = await deps.findRecoverableAccount();
    if (current.ok && current.userId === userId) await deps.deleteAccount(userId);
  }
  deps.log("admin_invite_accept_failed", code);
  return { ok: false, error: code };
}
