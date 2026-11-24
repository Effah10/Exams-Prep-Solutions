import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  deliverSupportEmail,
  supportFromAddress,
  type MailDelivery,
  type SupportEmail,
} from "../support/support-mail.ts";

export type InvitationMessage = {
  email: string;
  fullName: string;
  acceptUrl: string;
  expiresAt: string;
  invitedBy: string;
};

export type DeliveryMode = "local-sink" | "resend" | "none";

type DeliveryEnv = {
  NODE_ENV?: string;
  RESEND_API_KEY?: string;
  NEXT_PUBLIC_APP_URL?: string;
};

type DeliverOptions = {
  apiKey?: string;
  fetchImpl?: typeof fetch;
  from?: string;
  /** Override mode for tests. Production callers omit this. */
  mode?: DeliveryMode;
  env?: DeliveryEnv;
};

/**
 * Development writes invitations to ./.local-mail-sink (git-ignored).
 * Production uses Resend only when RESEND_API_KEY and NEXT_PUBLIC_APP_URL are set.
 */
export function invitationDeliveryMode(env: DeliveryEnv = process.env): DeliveryMode {
  if (env.NODE_ENV !== "production") return "local-sink";
  return resendConfigured(env) ? "resend" : "none";
}

export function buildInvitationEmail(message: InvitationMessage, from?: string): SupportEmail {
  const name = singleLine(message.fullName, 120) || "there";
  const invitedBy = singleLine(message.invitedBy, 120) || "the Exam Prep Solutions team";
  const expires = formatExpiry(message.expiresAt);
  const acceptUrl = safeAcceptUrl(message.acceptUrl);

  const text = [
    `Hello ${name},`,
    "",
    `${invitedBy} invited you to join the Exam Prep Solutions admin team.`,
    "",
    "Open this personal link to set your password and finish joining:",
    acceptUrl,
    "",
    `This invitation expires ${expires}.`,
    "",
    "If you were not expecting this email, you can ignore it.",
    "",
    "Exam Prep Solutions",
    "https://examsprepsolutions.com",
  ].join("\n");

  const html = [
    "<div style=\"font-family:Georgia,'Times New Roman',serif;color:#14213d;line-height:1.5;max-width:560px\">",
    "<p style=\"margin:0 0 8px;font-size:13px;letter-spacing:0.08em;text-transform:uppercase;color:#5c6b7a\">Exam Prep Solutions</p>",
    `<h1 style="margin:0 0 16px;font-size:28px;line-height:1.2">You're invited to the admin team</h1>`,
    `<p style="margin:0 0 16px">Hello ${escapeHtml(name)},</p>`,
    `<p style="margin:0 0 16px">${escapeHtml(invitedBy)} invited you to join the Exam Prep Solutions admin workspace.</p>`,
    `<p style="margin:0 0 24px"><a href="${escapeHtml(acceptUrl)}" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;padding:12px 18px;border-radius:8px;font-family:Arial,sans-serif;font-size:15px">Accept invitation</a></p>`,
    `<p style="margin:0 0 16px;font-size:14px;color:#5c6b7a">Or paste this link into your browser:<br><span style="word-break:break-all">${escapeHtml(acceptUrl)}</span></p>`,
    `<p style="margin:0 0 16px;font-size:14px;color:#5c6b7a">This personal invitation expires ${escapeHtml(expires)} and can only be used once.</p>`,
    "<p style=\"margin:0;font-size:13px;color:#5c6b7a\">If you were not expecting this email, you can ignore it.</p>",
    "</div>",
  ].join("");

  return {
    from: supportFromAddress(from),
    to: message.email.trim().toLowerCase(),
    subject: "Your Exam Prep Solutions admin invitation",
    text,
    html,
  };
}

export async function deliverInvitation(
  message: InvitationMessage,
  options: DeliverOptions = {},
): Promise<MailDelivery> {
  const mode = options.mode ?? invitationDeliveryMode(options.env ?? process.env);
  if (mode === "none") return "unconfigured";

  if (mode === "local-sink") {
    const dir = path.join(process.cwd(), ".local-mail-sink");
    await mkdir(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const safeEmail = message.email.replace(/[^a-z0-9@._-]/gi, "_");
    const email = buildInvitationEmail(message, options.from);
    await writeFile(
      path.join(dir, `${stamp}-${safeEmail}.json`),
      `${JSON.stringify(
        {
          to: email.to,
          from: email.from,
          subject: email.subject,
          acceptUrl: message.acceptUrl,
          expiresAt: message.expiresAt,
          invitedBy: message.invitedBy,
          fullName: message.fullName,
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    return "sent";
  }

  return deliverSupportEmail(buildInvitationEmail(message, options.from), {
    apiKey: options.apiKey ?? process.env.RESEND_API_KEY,
    fetchImpl: options.fetchImpl,
  });
}

function resendConfigured(env: DeliveryEnv) {
  const key = env.RESEND_API_KEY?.trim() ?? "";
  const appUrl = env.NEXT_PUBLIC_APP_URL?.trim() ?? "";
  if (!key || key.startsWith("NEXT_PUBLIC_") || key === "your-resend-key") return false;
  if (!appUrl || !/^https?:\/\//i.test(appUrl)) return false;
  return true;
}

function safeAcceptUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.toString();
  } catch {
    return "";
  }
}

function formatExpiry(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "soon";
  return new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(date) + " UTC";
}

function singleLine(value: string, max: number) {
  return value.replace(/[\u0000\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
