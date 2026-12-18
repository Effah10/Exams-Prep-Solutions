import { createHmac, timingSafeEqual } from "node:crypto";

/** Paystack webhook signature: HMAC SHA512 hex digest of the raw request body. */
export function paystackSignature(rawBody: string, credential: string) {
  return createHmac("sha512", credential).update(rawBody, "utf8").digest("hex");
}

export function paystackSignatureMatches(rawBody: string, signature: string | null, credential: string) {
  if (!signature || !credential) return false;
  const expected = paystackSignature(rawBody, credential);
  const left = Buffer.from(expected, "utf8");
  const right = Buffer.from(signature, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
