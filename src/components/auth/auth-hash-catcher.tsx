"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import {
  AUTH_ERROR_CODES,
  normalizeAuthError,
  recoveryErrorPath,
  withAuthError,
} from "@/lib/auth/links";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { authRoutes } from "@/lib/constants/routes";

function isKnownAuthError(value: string | null) {
  return Boolean(value && AUTH_ERROR_CODES.includes(value as (typeof AUTH_ERROR_CODES)[number]));
}

export function AuthHashCatcher() {
  const router = useRouter();

  useEffect(() => {
    const { pathname, search, hash } = window.location;
    const query = new URLSearchParams(search);
    const hashParams = new URLSearchParams(hash.replace(/^#/, ""));
    const type = query.get("type") ?? hashParams.get("type") ?? undefined;
    const next = query.get("next");
    const isRecovery = type === "recovery" || next === authRoutes.resetPassword;

    if (!pathname.startsWith(authRoutes.callback)) {
      const dirtyError = normalizeAuthError(
        query.get("error"),
        query.get("error_code"),
        query.get("error_description"),
      );

      if (
        query.get("error_code") ||
        query.get("error_description") ||
        (query.get("error") && !isKnownAuthError(query.get("error")))
      ) {
        router.replace(
          isRecovery
            ? recoveryErrorPath(dirtyError ?? "invalid")
            : withAuthError(authRoutes.login, dirtyError ?? "invalid"),
        );
        return;
      }
    }

    const accessToken = hashParams.get("access_token");
    const refreshToken = hashParams.get("refresh_token");
    const hashError = normalizeAuthError(
      hashParams.get("error"),
      hashParams.get("error_code"),
      hashParams.get("error_description"),
    );

    if (hashError) {
      router.replace(
        isRecovery ? recoveryErrorPath(hashError) : withAuthError(authRoutes.login, hashError),
      );
      return;
    }

    if (!accessToken || !refreshToken) {
      return;
    }

    const supabase = createSupabaseBrowserClient();
    void supabase.auth
      .setSession({
        access_token: accessToken,
        refresh_token: refreshToken,
      })
      .then(({ error }) => {
        window.history.replaceState(null, "", pathname);
        if (error) {
          router.replace(
            isRecovery ? recoveryErrorPath("expired") : withAuthError(authRoutes.login, "expired"),
          );
          return;
        }

        router.replace(
          type === "recovery" || next === authRoutes.resetPassword
            ? authRoutes.resetPassword
            : authRoutes.continue,
        );
      });
  }, [router]);

  return null;
}
