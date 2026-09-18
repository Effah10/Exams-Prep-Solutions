const SHARED = ["common", "language", "validation", "errors", "a11y", "meta"] as const;

function unique(namespaces: readonly string[]) {
  return [...new Set(namespaces)];
}

/**
 * Public visitors do not receive admin or student dictionaries.
 * Pathnames stay unprefixed; this only changes which messages are sent.
 */
export function namespacesForPathname(pathname: string) {
  if (pathname === "/admin/login" || pathname.startsWith("/admin/login/")) {
    return unique([...SHARED, "nav", "auth"]);
  }

  if (pathname.startsWith("/admin")) {
    return unique([...SHARED, "nav", "admin", "content"]);
  }

  if (pathname.startsWith("/student")) {
    return unique([...SHARED, "nav", "student"]);
  }

  if (
    pathname.startsWith("/login") ||
    pathname.startsWith("/register") ||
    pathname.startsWith("/forgot-password") ||
    pathname.startsWith("/reset-password") ||
    pathname.startsWith("/auth")
  ) {
    return unique([...SHARED, "nav", "auth"]);
  }

  return unique([...SHARED, "nav", "footer", "home", "public"]);
}

export function pickMessages(
  messages: Record<string, unknown>,
  pathname: string,
): Record<string, unknown> {
  const picked: Record<string, unknown> = {};

  for (const namespace of namespacesForPathname(pathname)) {
    if (namespace in messages) {
      picked[namespace] = messages[namespace];
    }
  }

  return picked;
}
