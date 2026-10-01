import { type NextRequest } from "next/server";

import { updateSession } from "@/lib/supabase/middleware";

export async function proxy(request: NextRequest) {
  return updateSession(request);
}

/**
 * Route handlers under /api refresh and persist their own auth cookies and run their own checks,
 * and the proxy redirects only apply to /student and /admin pages, so /api is skipped.
 * Pages (including prefetches) stay covered: Server Components cannot persist a rotated refresh
 * token, so the proxy must refresh the session before any page render that reads auth.
 */
export const config = {
  matcher: [
    "/((?!api/|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|css|js|map|txt|xml|webmanifest|woff2?|ttf)$).*)",
  ],
};
