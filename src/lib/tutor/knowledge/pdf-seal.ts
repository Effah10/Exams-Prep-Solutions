import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/** Proves the server produced this extraction. It is not a Supabase credential. */
export function tutorPdfExtractionSeal(bytes: Uint8Array, extractionText: string, notes: readonly string[], secret: string) {
  const digest = createHash("sha256").update(bytes).digest("hex");
  const message = `${digest}\n${extractionText.trim()}\n${notes.join("\n")}`;
  return createHmac("sha256", secret).update(message).digest("hex");
}

/** Binds a stored curriculum file to the bytes the server hashed. */
export function tutorCurriculumFileSeal(sha256: string, byteSize: number, pageCount: number, storagePath: string, secret: string) {
  return createHmac("sha256", secret).update(`curriculum\n${sha256}\n${byteSize}\n${pageCount}\n${storagePath}`).digest("hex");
}

/** Proves the server removed both stored objects before the row can be deleted. */
export function tutorCurriculumRemovalSeal(fileId: string, sha256: string, storagePath: string, secret: string) {
  return createHmac("sha256", secret).update(`removed\n${fileId}\n${sha256}\n${storagePath}`).digest("hex");
}

/** Binds one extracted page window to the parent file. Page numbers stay the PDF positions. */
export function tutorCurriculumRangeSeal(sha256: string, pageStart: number, pageEnd: number, extractionText: string, notes: readonly string[], secret: string) {
  return createHmac("sha256", secret).update(`range\n${sha256}\n${pageStart}\n${pageEnd}\n${extractionText.trim()}\n${notes.join("\n")}`).digest("hex");
}

export function tutorPdfExtractionSealMatches(expected: string, actual: string) {
  const left = Buffer.from(expected);
  const right = Buffer.from(actual);
  return left.length === right.length && left.length === 64 && timingSafeEqual(left, right);
}
