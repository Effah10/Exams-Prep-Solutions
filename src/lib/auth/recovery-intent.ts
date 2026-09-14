import "server-only";

import { cookies } from "next/headers";

const COOKIE = "eps_recovery_intent";
const MAX_AGE_SECONDS = 60 * 60;

function cookieOptions(maxAge = MAX_AGE_SECONDS) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    maxAge,
    secure: process.env.NODE_ENV === "production",
  };
}

export async function markRecoveryIntent() {
  const store = await cookies();
  store.set(COOKIE, "1", cookieOptions());
}

export async function hasRecoveryIntent() {
  const store = await cookies();
  return store.get(COOKIE)?.value === "1";
}

export async function clearRecoveryIntent() {
  const store = await cookies();
  store.set(COOKIE, "", cookieOptions(0));
}
