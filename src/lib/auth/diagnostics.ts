import "server-only";

const sensitive = /password|token|secret|authorization|cookie|email_link|recovery_url|redirect_to|access_token|refresh_token|token_hash|confirmation_url/i;

function sanitize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sanitize);
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        sensitive.test(key) ? "[redacted]" : sanitize(entry),
      ]),
    );
  }

  if (typeof value === "string" && value.length > 180) {
    return `${value.slice(0, 180)}…`;
  }

  return value;
}

export function logAuthEvent(event: string, details?: Record<string, unknown>) {
  console.info(
    JSON.stringify({
      source: "auth",
      event,
      ...((sanitize(details) as Record<string, unknown>) ?? {}),
    }),
  );
}
