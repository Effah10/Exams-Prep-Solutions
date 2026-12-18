import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import {
  RECOVERY_INTENT_COOKIE,
  middlewareLoginRedirectLocation,
  parseRecoveryIntent,
  recoverySessionRedirect,
  trustedAppRedirectLocation,
} from "@/lib/auth/recovery";
import { getAnonymousLoginPath } from "@/lib/auth/safe-redirect";
import { getPublicEnv } from "@/lib/env";

function nextWithPath(request: NextRequest, pathname: string) {
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-pathname", pathname);

  return NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });
}

function copyCookies(from: NextResponse, to: NextResponse) {
  from.cookies.getAll().forEach((cookie) => {
    to.cookies.set(cookie);
  });

  return to;
}

export async function updateSession(request: NextRequest) {
  const env = getPublicEnv();
  const { pathname } = request.nextUrl;

  // Disposable local harnesses and /api/dev helpers must not be reachable in
  // production, even when EPS_ALLOW_DEV_FIXTURES=1. Return a real HTTP 404
  // before page/API render so harness-db never runs on hosted.
  if (
    process.env.NODE_ENV === "production"
    && (pathname.startsWith("/dev/") || pathname.startsWith("/api/dev/"))
  ) {
    return new NextResponse("Not Found", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }

  let response = nextWithPath(request, pathname);

  const supabase = createServerClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });
        response = nextWithPath(request, pathname);
        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, options);
        });
      },
    },
  });

  let user = null;
  try {
    const result = await supabase.auth.getUser();
    user = result.data.user;
  } catch {
    // Treat an unavailable Auth service as anonymous for routing. Public auth
    // forms must remain usable; their actions show the recoverable connection
    // status instead of replacing the page with an error boundary.
  }

  const recoveryIntent = parseRecoveryIntent(request.cookies.get(RECOVERY_INTENT_COOKIE)?.value);
  const recoveryPath = recoverySessionRedirect(pathname, Boolean(recoveryIntent && user));

  if (recoveryPath) {
    const location = trustedAppRedirectLocation(recoveryPath, env.NEXT_PUBLIC_APP_URL);
    // NextResponse.redirect requires an absolute URL; resolve loopback-relative paths
    // against the request origin so hosted APP_URL never pulls local sessions away.
    const absolute =
      location.startsWith("http://") || location.startsWith("https://")
        ? location
        : new URL(location, request.nextUrl.origin).href;
    return copyCookies(response, NextResponse.redirect(absolute, 307));
  }

  const loginPath = getAnonymousLoginPath(pathname);

  if (!user && loginPath) {
    const nextTarget = request.nextUrl.search ? `${pathname}${request.nextUrl.search}` : pathname;
    const next = new URLSearchParams({ next: nextTarget });
    // Loopback requests stay relative so a hosted APP_URL in .env.local cannot yank
    // local browsers to production. Non-loopback keeps absolute APP_URL redirects.
    const location = middlewareLoginRedirectLocation(
      `${loginPath}?${next.toString()}`,
      env.NEXT_PUBLIC_APP_URL,
      request.nextUrl.hostname,
    );
    const absolute =
      location.startsWith("http://") || location.startsWith("https://")
        ? location
        : new URL(location, request.nextUrl.origin).href;
    return copyCookies(response, NextResponse.redirect(absolute, 307));
  }

  return response;
}
