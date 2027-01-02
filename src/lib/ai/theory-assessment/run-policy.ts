const REFUSED = ["AI_RUN_INVALID", "AI_RUN_NOT_FOUND", "AI_RUN_NOT_PENDING"];

/** Stores a finished provider reply again after a lost connection, so the paid call is never repeated for it. */
export async function retryTheoryAiCompletion<T>(
  write: () => Promise<{ ok: true; value: T } | { ok: false; message: string }>,
  attempts = 3,
): Promise<{ ok: true; value: T } | { ok: false; message: string }> {
  let last: { ok: false; message: string } = { ok: false, message: "" };
  for (let attempt = 0; attempt < Math.max(1, attempts); attempt += 1) {
    const result = await write();
    if (result.ok) return result;
    last = result;
    if (REFUSED.some((code) => result.message.includes(code))) return result;
  }
  return last;
}
