import "server-only";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { authRoutes } from "@/lib/constants/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import {
  RECOVERY_INTENT_COOKIE,
  parseRecoveryIntent,
  serializeRecoveryIntent,
  type RecoveryPortal,
} from "./recovery.ts";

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

export async function markRecoveryIntent(portal: RecoveryPortal = "student") {
  const store = await cookies();
  store.set(RECOVERY_INTENT_COOKIE, serializeRecoveryIntent(portal), cookieOptions());
}

export async function readRecoveryIntent() {
  const store = await cookies();
  return parseRecoveryIntent(store.get(RECOVERY_INTENT_COOKIE)?.value);
}

export async function hasRecoveryIntent() {
  return Boolean(await readRecoveryIntent());
}

export async function clearRecoveryIntent() {
  const store = await cookies();
  store.set(RECOVERY_INTENT_COOKIE, "", cookieOptions(0));
}

export async function getRecoverySessionUser() {
  const intent = await readRecoveryIntent();

  if (!intent) {
    return { intent: null, user: null };
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return { intent, user };
}

export async function redirectIfRecoverySession() {
  const { user } = await getRecoverySessionUser();

  if (user) {
    redirect(authRoutes.resetPassword);
  }
}
