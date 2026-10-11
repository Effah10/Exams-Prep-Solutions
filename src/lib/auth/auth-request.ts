export type AuthRequestFailure = {
  code: string;
  message: string;
};

export type AuthRequestResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: AuthRequestFailure };

/**
 * Supabase normally returns Auth errors, but transport failures can reject the
 * promise. Keep those failures inside the form/callback flow instead of
 * allowing a Server Action error boundary to replace the whole screen.
 */
export async function captureAuthRequest<T>(request: () => Promise<T>): Promise<AuthRequestResult<T>> {
  try {
    return { ok: true, value: await request() };
  } catch (error) {
    const record = error && typeof error === "object" ? (error as Record<string, unknown>) : null;
    const message = error instanceof Error
      ? error.message
      : typeof record?.message === "string"
        ? record.message
        : "Authentication service request failed";
    const code = typeof record?.code === "string" ? record.code : "auth_request_failed";

    return {
      ok: false,
      error: {
        code,
        message: message.slice(0, 500),
      },
    };
  }
}
