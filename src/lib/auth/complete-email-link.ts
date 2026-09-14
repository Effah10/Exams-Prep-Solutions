"use server";

import { redirect } from "next/navigation";
import type { EmailOtpType } from "@supabase/supabase-js";

import { classifyAuthFailure } from "@/lib/auth/classify-error";
import { logAuthEvent } from "@/lib/auth/diagnostics";
import { recoveryErrorPath, withAuthError, withAuthNotice } from "@/lib/auth/links";
import { resolveAppProfile } from "@/lib/auth/profile";
import { hasRecoveryIntent } from "@/lib/auth/recovery-intent";
import { getPostAuthPath } from "@/lib/auth/safe-redirect";
import { authRoutes } from "@/lib/constants/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const otpTypes: EmailOtpType[] = [
  "signup",
  "recovery",
  "invite",
  "magiclink",
  "email",
  "email_change",
];

function isOtpType(value: string): value is EmailOtpType {
  return otpTypes.includes(value as EmailOtpType);
}

function failurePath(
  isRecovery: boolean,
  error?: { code?: string; message?: string } | null,
) {
  const kind = classifyAuthFailure(error);
  logAuthEvent("email_link_failed", { code: error?.code ?? kind, kind });

  if (isRecovery) {
    if (kind === "pkce" || kind === "rate_limit" || kind === "config" || kind === "expired") {
      return recoveryErrorPath(kind === "expired" ? "expired" : kind);
    }

    return recoveryErrorPath("invalid");
  }

  if (kind === "pkce" || kind === "rate_limit" || kind === "config") {
    return withAuthError(authRoutes.login, kind);
  }

  if (kind === "expired") {
    return withAuthNotice(authRoutes.login, "link_used");
  }

  return withAuthNotice(authRoutes.login, "confirmed");
}

export async function completeEmailLinkAction(formData: FormData) {
  const code = String(formData.get("code") ?? "").trim();
  const tokenHash = String(formData.get("token_hash") ?? "").trim();
  const type = String(formData.get("type") ?? "");
  const next = String(formData.get("next") ?? "");
  const supabase = await createSupabaseServerClient();
  const recoveryIntent = await hasRecoveryIntent();
  const isRecovery =
    type === "recovery" || next === authRoutes.resetPassword || recoveryIntent;

  const result = tokenHash
    ? await supabase.auth.verifyOtp({
        type: isOtpType(type) ? type : isRecovery ? "recovery" : "email",
        token_hash: tokenHash,
      })
    : code
      ? await supabase.auth.exchangeCodeForSession(code)
      : { data: { user: null, session: null }, error: { message: "missing_link", code: "invalid" } };

  if (result.error) {
    redirect(failurePath(isRecovery, result.error));
  }

  const user = result.data.user ?? result.data.session?.user ?? (await supabase.auth.getUser()).data.user;

  if (!user) {
    logAuthEvent("email_link_no_user", { kind: isRecovery ? "recovery" : "signup" });
    redirect(isRecovery ? recoveryErrorPath("invalid") : withAuthNotice(authRoutes.login, "confirmed"));
  }

  const lookup = await resolveAppProfile(supabase, user);

  if (isRecovery) {
    redirect(authRoutes.resetPassword);
  }

  if (lookup.status !== "found") {
    logAuthEvent("email_link_profile_unresolved", {
      code: lookup.status === "error" ? lookup.code : "missing",
    });
    redirect(withAuthNotice(authRoutes.login, "confirmed"));
  }

  redirect(getPostAuthPath(lookup.profile.role));
}
