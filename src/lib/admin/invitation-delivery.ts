import "server-only";

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

export type InvitationMessage = {
  email: string;
  fullName: string;
  acceptUrl: string;
  expiresAt: string;
  invitedBy: string;
};

type DeliveryMode = "local-sink" | "none";

/**
 * Development writes invitations to ./.local-mail-sink (git-ignored) instead of
 * sending email. Production refuses to create invitations until a real
 * delivery channel is wired in here.
 */
export function invitationDeliveryMode(): DeliveryMode {
  if (process.env.NODE_ENV !== "production") return "local-sink";
  return "none";
}

export async function deliverInvitation(message: InvitationMessage): Promise<boolean> {
  if (invitationDeliveryMode() !== "local-sink") return false;

  const dir = path.join(process.cwd(), ".local-mail-sink");
  await mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const safeEmail = message.email.replace(/[^a-z0-9@._-]/gi, "_");
  await writeFile(
    path.join(dir, `${stamp}-${safeEmail}.json`),
    `${JSON.stringify({ to: message.email, subject: "Your Exam Prep Solutions admin invitation", ...message }, null, 2)}\n`,
    "utf8",
  );
  return true;
}
