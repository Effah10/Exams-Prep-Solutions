import assert from "node:assert/strict";
import test from "node:test";

import { completeInvitationAcceptance, type AcceptanceDeps } from "./invite-acceptance.ts";

type Account = { id: string; email: string; invitationId: string | null; password: string; member: boolean };

/** In-memory auth + invitation state with the same rules as migration 018. */
function world(options: { existing?: Account[]; invitationState?: "pending" | "revoked" } = {}) {
  const invitation = { id: "inv-1", email: "new@school.test", state: options.invitationState ?? "pending", acceptedBy: null as string | null };
  const accounts = new Map<string, Account>((options.existing ?? []).map((account) => [account.id, account]));
  const calls: string[] = [];
  let sequence = 0;
  let failNextAccept: "network" | "network-after-commit" | null = null;

  const byEmail = () => [...accounts.values()].find((account) => account.email === invitation.email);

  const deps = (password: string): AcceptanceDeps => ({
    async createAccount() {
      calls.push("create");
      if (byEmail()) return { error: "email_exists", code: "email_exists" };
      const id = `user-${++sequence}`;
      accounts.set(id, { id, email: invitation.email, invitationId: invitation.id, password, member: false });
      return { userId: id };
    },
    async findRecoverableAccount() {
      calls.push("find");
      const account = byEmail();
      if (!account || account.invitationId !== invitation.id || account.member) return { ok: true, userId: null };
      return { ok: true, userId: account.id };
    },
    async setPassword(userId) {
      calls.push(`password:${userId}`);
      const account = accounts.get(userId);
      if (!account) return false;
      account.password = password;
      return true;
    },
    async acceptInvitation(userId) {
      calls.push(`accept:${userId}`);
      if (failNextAccept === "network") {
        failNextAccept = null;
        return { ok: false, error: { message: "network" } };
      }
      const account = accounts.get(userId);
      if (invitation.state === "revoked") return { ok: false, error: { message: "invitation_revoked" } };
      if (invitation.acceptedBy) return { ok: false, error: { message: "invitation_used" } };
      if (!account || account.invitationId !== invitation.id) return { ok: false, error: { message: "account_not_eligible" } };
      account.member = true;
      invitation.acceptedBy = userId;
      if (failNextAccept === "network-after-commit") {
        failNextAccept = null;
        return { ok: false, error: { message: "network" } };
      }
      return { ok: true };
    },
    async acceptedBy() {
      return invitation.acceptedBy;
    },
    async deleteAccount(userId) {
      calls.push(`delete:${userId}`);
      accounts.delete(userId);
    },
    log() {},
  });

  return {
    invitation,
    accounts,
    calls,
    deps,
    failNextAccept(mode: "network" | "network-after-commit") {
      failNextAccept = mode;
    },
  };
}

test("fresh acceptance creates, binds and never deletes", async () => {
  const w = world();
  const outcome = await completeInvitationAcceptance(w.deps("first-password"));
  assert.deepEqual(outcome, { ok: true, userId: "user-1" });
  assert.equal(w.accounts.get("user-1")?.member, true);
  assert.ok(!w.calls.some((call) => call.startsWith("delete")));
});

test("failure between account creation and membership keeps the account and a retry recovers it", async () => {
  const w = world();
  w.failNextAccept("network");
  const first = await completeInvitationAcceptance(w.deps("first-password"));
  assert.deepEqual(first, { ok: false, error: "unknown" });
  assert.equal(w.accounts.size, 1, "the stamped account is kept for the retry");
  assert.equal(w.accounts.get("user-1")?.member, false);

  const retry = await completeInvitationAcceptance(w.deps("second-password"));
  assert.deepEqual(retry, { ok: true, userId: "user-1" });
  assert.equal(w.accounts.size, 1, "no second account");
  assert.equal(w.accounts.get("user-1")?.password, "second-password", "the retrying invitee chooses the password");
  assert.ok(!w.calls.some((call) => call.startsWith("delete")));
});

test("a lost response after the membership committed is treated as success", async () => {
  const w = world();
  w.failNextAccept("network-after-commit");
  const outcome = await completeInvitationAcceptance(w.deps("pw-12345678"));
  assert.deepEqual(outcome, { ok: true, userId: "user-1" });
  assert.ok(!w.calls.some((call) => call.startsWith("delete")));
});

test("an unrelated account with the invited email is never modified, promoted or deleted", async () => {
  const unrelated: Account = { id: "student-9", email: "new@school.test", invitationId: null, password: "theirs", member: false };
  const w = world({ existing: [unrelated] });
  const outcome = await completeInvitationAcceptance(w.deps("attacker-password"));
  assert.deepEqual(outcome, { ok: false, error: "email_registered" });
  assert.equal(w.accounts.get("student-9")?.password, "theirs");
  assert.equal(w.accounts.get("student-9")?.member, false);
  assert.ok(!w.calls.some((call) => call.startsWith("password") || call.startsWith("accept") || call.startsWith("delete")));
});

test("an account stamped for a different invitation is not reused", async () => {
  const other: Account = { id: "user-x", email: "new@school.test", invitationId: "inv-old", password: "old", member: false };
  const w = world({ existing: [other] });
  const outcome = await completeInvitationAcceptance(w.deps("pw-12345678"));
  assert.deepEqual(outcome, { ok: false, error: "email_registered" });
  assert.equal(w.accounts.get("user-x")?.password, "old");
});

test("a terminal invitation error discards only the account this invitation created", async () => {
  const w = world({ invitationState: "revoked" });
  const outcome = await completeInvitationAcceptance(w.deps("pw-12345678"));
  assert.deepEqual(outcome, { ok: false, error: "invitation_revoked" });
  assert.deepEqual(w.calls.filter((call) => call.startsWith("delete")), ["delete:user-1"]);
  assert.equal(w.accounts.size, 0);
});

test("a non-terminal refusal keeps the account for a later retry", async () => {
  const w = world();
  const deps = w.deps("pw-12345678");
  const outcome = await completeInvitationAcceptance({
    ...deps,
    acceptInvitation: async () => ({ ok: false, error: { message: "account_not_eligible" } }),
  });
  assert.deepEqual(outcome, { ok: false, error: "account_not_eligible" });
  assert.equal(w.accounts.size, 1);
  assert.ok(!w.calls.some((call) => call.startsWith("delete")));
});
