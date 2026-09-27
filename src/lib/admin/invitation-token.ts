import "server-only";

import { createHash, randomBytes } from "node:crypto";

/** 32 random bytes, base64url (43 chars). Only the SHA-256 hex digest is stored. */
export function createInvitationToken() {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashInvitationToken(token) };
}

export function hashInvitationToken(token: string) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}
