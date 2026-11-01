"use server";

import { clearPasswordUpdated } from "@/lib/auth/recovery-intent";

/** Clears the short-lived password-updated notice cookie without changing the session. */
export async function clearPasswordUpdatedAction() {
  await clearPasswordUpdated();
}
