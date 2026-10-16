import "server-only";

import { cookies } from "next/headers";

const CONFIRMATION_HINT_COOKIE = "eps_confirm_email";
const MAX_AGE_SECONDS = 60 * 15;

function cookieOptions(maxAge = MAX_AGE_SECONDS) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    maxAge,
    secure: process.env.NODE_ENV === "production",
  };
}

export async function rememberConfirmationEmail(email: string) {
  const normalized = email.trim().toLowerCase();
  if (!normalized.includes("@")) {
    return;
  }

  const store = await cookies();
  store.set(CONFIRMATION_HINT_COOKIE, normalized, cookieOptions());
}

export async function readConfirmationEmail() {
  const store = await cookies();
  const value = store.get(CONFIRMATION_HINT_COOKIE)?.value?.trim().toLowerCase() ?? "";
  return value.includes("@") ? value : "";
}
