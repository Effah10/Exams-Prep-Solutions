import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import {
  PASSWORD_UPDATED_COOKIE,
  parseRecoveryPortal,
  passwordUpdatedLoginDestination,
} from "@/lib/auth/recovery";
import { clearPasswordUpdated } from "@/lib/auth/recovery-intent";

/** Clears the completion notice, then opens login. It does not sign anyone in or out. */
export async function GET(request: Request) {
  const store = await cookies();
  const portal = parseRecoveryPortal(store.get(PASSWORD_UPDATED_COOKIE)?.value);
  if (portal) {
    await clearPasswordUpdated();
  }
  return NextResponse.redirect(new URL(passwordUpdatedLoginDestination(portal), request.url), 303);
}
