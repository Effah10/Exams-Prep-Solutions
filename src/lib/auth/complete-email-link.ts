"use server";

import { redirect } from "next/navigation";
import type { EmailOtpType } from "@supabase/supabase-js";

import { classifyAuthFailure } from "@/lib/auth/classify-error";
import { captureAuthRequest } from "@/lib/auth/auth-request";
import { logAuthEvent } from "@/lib/auth/diagnostics";
import { recoveryErrorPath, withAuthError, withAuthNotice } from "@/lib/auth/links";
import { resolveAppProfile } from "@/lib/auth/profile";
import {
  canResetPassword,
  isRecoveryEmailLink,
  parseRecoveryPortal,
  type RecoveryPortal,
} from "@/lib/auth/recovery";
import { clearRecoveryIntent, markRecoveryIntent, readRecoveryIntent } from "@/lib/auth/recovery-intent";
import { getPostAuthPath } from "@/lib/auth/safe-redirect";
import { pathAfterAuth } from "@/lib/billing/pending-plan";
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
  portal: RecoveryPortal,
  error?: { code?: string; message?: string } | null,
) {
  const kind = classifyAuthFailure(error);
  logAuthEvent("email_link_failed", { code: error?.code ?? kind, kind });

  if (isRecovery) {
    if (kind === "pkce" || kind === "rate_limit" || kind === "email_delivery" || kind === "config" || kind === "expired" || kind === "connection") {
      return recoveryErrorPath(kind === "expired" ? "expired" : kind === "connection" ? "invalid" : kind, portal);
    }

    return recoveryErrorPath("invalid", portal);
  }

  if (kind === "pkce" || kind === "rate_limit" || kind === "email_delivery" || kind === "config" || kind === "connection") {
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
  const storedIntent = await readRecoveryIntent();
  const portal =
    parseRecoveryPortal(String(formData.get("from") ?? "")) ?? storedIntent?.portal ?? "student";
  const supabase = await createSupabaseServerClient();
  const isRecovery = isRecoveryEmailLink({
    type,
    next,
    hasIntent: Boolean(storedIntent),
  });

  if (!tokenHash && !code) {
    redirect(failurePath(isRecovery, portal, { message: "missing_link", code: "invalid" }));
  }

  const request = await captureAuthRequest(() => tokenHash
    ? supabase.auth.verifyOtp({
        type: isOtpType(type) ? type : isRecovery ? "recovery" : "email",
        token_hash: tokenHash,
      })
    : supabase.auth.exchangeCodeForSession(code));
  const result = request.ok
    ? request.value
    : { data: { user: null, session: null }, error: request.error };

  if (result.error) {
    redirect(failurePath(isRecovery, portal, result.error));
  }

  const currentUser = result.data.user || result.data.session?.user
    ? null
    : await captureAuthRequest(() => supabase.auth.getUser());
  if (currentUser && !currentUser.ok) {
    redirect(failurePath(isRecovery, portal, currentUser.error));
  }
  const user = result.data.user ?? result.data.session?.user ?? (currentUser?.ok ? currentUser.value.data.user : null);

  if (!user) {
    logAuthEvent("email_link_no_user", { kind: isRecovery ? "recovery" : "signup" });
    redirect(isRecovery ? recoveryErrorPath("invalid", portal) : withAuthNotice(authRoutes.login, "confirmed"));
  }

  if (isRecovery) {
    await markRecoveryIntent(portal);
    const recoveryLookup = await captureAuthRequest(() => supabase.auth.getUser());
    if (!recoveryLookup.ok) {
      redirect(failurePath(true, portal, recoveryLookup.error));
    }
    const { user: recoveryUser } = recoveryLookup.value.data;

    if (!canResetPassword({ hasIntent: true, hasUser: Boolean(recoveryUser) })) {
      redirect(recoveryErrorPath("invalid", portal));
    }

    redirect(authRoutes.resetPassword);
  }

  await clearRecoveryIntent();
  const profileLookup = await captureAuthRequest(() => resolveAppProfile(supabase, user));
  if (!profileLookup.ok) {
    redirect(failurePath(false, portal, profileLookup.error));
  }
  const lookup = profileLookup.value;

  if (lookup.status !== "found") {
    logAuthEvent("email_link_profile_unresolved", {
      code: lookup.status === "error" ? lookup.code : "missing",
    });
    redirect(withAuthNotice(authRoutes.login, "confirmed"));
  }

  redirect(await pathAfterAuth(lookup.profile.role));
}
