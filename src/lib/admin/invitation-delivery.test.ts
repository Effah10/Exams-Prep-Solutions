import assert from "node:assert/strict";
import test from "node:test";

import { ADMIN_PERMISSION_PRESETS } from "./permissions.ts";
import { completeInvitationAcceptance, type AcceptanceDeps } from "./invite-acceptance.ts";
import {
  buildInvitationEmail,
  deliverInvitation,
  invitationDeliveryMode,
  type InvitationMessage,
} from "./invitation-delivery.ts";
import { inviteSchema } from "./team-validation.ts";

const message: InvitationMessage = {
  email: "contributor@school.test",
  fullName: "Content Contributor",
  acceptUrl: "https://examsprepsolutions.com/admin/invite#token=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLM",
  expiresAt: "2026-12-01T12:00:00.000Z",
  invitedBy: "Tabtech Systems",
};

test("production invitations stay off without Resend settings", () => {
  assert.equal(invitationDeliveryMode({ NODE_ENV: "production" }), "none");
  assert.equal(
    invitationDeliveryMode({
      NODE_ENV: "production",
      RESEND_API_KEY: "re_test",
      NEXT_PUBLIC_APP_URL: "",
    }),
    "none",
  );
});

test("production invitations enable only when Resend and app URL are present", () => {
  assert.equal(
    invitationDeliveryMode({
      NODE_ENV: "production",
      RESEND_API_KEY: "re_test_key",
      NEXT_PUBLIC_APP_URL: "https://examsprepsolutions.com",
    }),
    "resend",
  );
  assert.equal(invitationDeliveryMode({ NODE_ENV: "development" }), "local-sink");
});

test("invitation mail uses the verified sender and the app acceptance link", () => {
  const email = buildInvitationEmail(message);

  assert.equal(email.from, "Exam Prep Solutions <notifications@auth.examsprepsolutions.com>");
  assert.equal(email.to, "contributor@school.test");
  assert.equal(email.subject, "Your Exam Prep Solutions admin invitation");
  assert.match(email.text, /https:\/\/examsprepsolutions\.com\/admin\/invite#token=/);
  assert.match(email.html, /Accept invitation/);
  assert.equal(email.html.includes("<script>"), false);
  assert.equal(email.text.includes("re_"), false);
});

test("mocked Resend delivery reports success without exposing secrets", async () => {
  const bodies: string[] = [];
  const result = await deliverInvitation(message, {
    mode: "resend",
    apiKey: "re_test_key",
    fetchImpl: async (_url, init) => {
      bodies.push(String(init?.body ?? ""));
      return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
    },
  });

  assert.equal(result, "sent");
  assert.equal(bodies.length, 1);
  assert.match(bodies[0]!, /admin\/invite#token=/);
  assert.equal(bodies[0]!.includes("re_test_key"), false);
  assert.equal(bodies[0]!.includes("Authorization"), false);
});

test("mocked Resend rejection is a clear failed delivery that can be retried", async () => {
  const failed = await deliverInvitation(message, {
    mode: "resend",
    apiKey: "re_test_key",
    fetchImpl: async () => new Response(JSON.stringify({ message: "provider rejected" }), { status: 422 }),
  });
  assert.equal(failed, "failed");

  const unconfigured = await deliverInvitation(message, {
    mode: "none",
    apiKey: "re_test_key",
  });
  assert.equal(unconfigured, "unconfigured");

  const retry = await deliverInvitation(message, {
    mode: "resend",
    apiKey: "re_test_key",
    fetchImpl: async () => new Response(JSON.stringify({ id: "email_2" }), { status: 200 }),
  });
  assert.equal(retry, "sent");
});

test("a Content contributor invitation can be accepted after delivery succeeds", async () => {
  const grants = [...ADMIN_PERMISSION_PRESETS.contentContributor];
  const parsed = inviteSchema.safeParse({
    email: "contributor@school.test",
    fullName: "Content Contributor",
    level: "sub_admin",
    permissions: grants,
    delegable: [],
  });
  assert.equal(parsed.success, true);
  if (!parsed.success) return;
  assert.deepEqual(parsed.data.permissions, ["content.view", "content.contribute"]);

  const delivery = await deliverInvitation(message, {
    mode: "resend",
    apiKey: "re_test_key",
    fetchImpl: async () => new Response(JSON.stringify({ id: "email_contributor" }), { status: 200 }),
  });
  assert.equal(delivery, "sent");

  let memberPermissions: string[] = [];
  const deps: AcceptanceDeps = {
    async createAccount() {
      return { userId: "user-contributor" };
    },
    async findRecoverableAccount() {
      return { ok: true, userId: null };
    },
    async setPassword() {
      return true;
    },
    async acceptInvitation(userId) {
      assert.equal(userId, "user-contributor");
      memberPermissions = grants;
      return { ok: true };
    },
    async acceptedBy() {
      return null;
    },
    async deleteAccount() {},
    log() {},
  };

  const accepted = await completeInvitationAcceptance(deps);
  assert.deepEqual(accepted, { ok: true, userId: "user-contributor" });
  assert.deepEqual(memberPermissions, ["content.view", "content.contribute"]);
});
