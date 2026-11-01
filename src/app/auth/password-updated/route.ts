import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import {
  PASSWORD_UPDATED_COOKIE,
  parseRecoveryPortal,
  passwordUpdatedRedirectLocation,
} from "@/lib/auth/recovery";
import { clearPasswordUpdated } from "@/lib/auth/recovery-intent";
import { getPublicEnv } from "@/lib/env";

/** Clears the completion notice, then opens login. It does not sign anyone in or out. */
export async function GET() {
  const store = await cookies();
  const portal = parseRecoveryPortal(store.get(PASSWORD_UPDATED_COOKIE)?.value);
  if (portal) {
    await clearPasswordUpdated();
  }

  const location = passwordUpdatedRedirectLocation(portal, getPublicEnv().NEXT_PUBLIC_APP_URL);
  // Relative Locations stay on the public Hostinger host; absolute ones use NEXT_PUBLIC_APP_URL.
  return new NextResponse(null, {
    status: 303,
    headers: { Location: location },
  });
}
