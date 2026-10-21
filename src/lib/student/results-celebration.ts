/** Presentation-only flag: never treat as proof of submission or achievement. */
const keyFor = (attemptId: string) => `eps.resultsCelebrate:${attemptId}`;

/** Call only after the server confirms a successful submission or expiry finalisation. */
export function markResultsCelebration(attemptId: string) {
  if (typeof window === "undefined" || !attemptId) return;
  try {
    sessionStorage.setItem(keyFor(attemptId), "1");
  } catch {
    /* private mode / quota — celebration simply does not play */
  }
}

/** Consumes the one-shot flag so refresh and Back do not replay the animation. */
export function consumeResultsCelebration(attemptId: string): boolean {
  if (typeof window === "undefined" || !attemptId) return false;
  try {
    const key = keyFor(attemptId);
    if (sessionStorage.getItem(key) !== "1") return false;
    sessionStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}
