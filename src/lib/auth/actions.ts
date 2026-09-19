"use server";

import { redirect } from "next/navigation";

import { logAuthEvent } from "@/lib/auth/diagnostics";
import { getAuthErrorMessage } from "@/lib/auth/errors";
import { portalLoginPath, studentSignupMetadata } from "@/lib/auth/portal-policy";
import { signInForPortal } from "@/lib/auth/portal-login";
import { resolveAppProfile } from "@/lib/auth/profile";
import {
  canResetPassword,
  parseRecoveryPortal,
  recoveryCallbackUrl,
  recoveryReturnLoginPath,
} from "@/lib/auth/recovery";
import { clearRecoveryIntent, markRecoveryIntent, readRecoveryIntent } from "@/lib/auth/recovery-intent";
import { getPostAuthPath } from "@/lib/auth/safe-redirect";
import { getPublicEnv } from "@/lib/env";
import { authRoutes, publicRoutes } from "@/lib/constants/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  forgotPasswordSchema,
  formFieldErrors,
  loginSchema,
  profileSchema,
  registerSchema,
  resetPasswordSchema,
  type AuthFormState,
} from "@/lib/validators/auth";

function readString(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

export async function registerStudentAction(
  _previous: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const parsed = registerSchema.safeParse({
    fullName: readString(formData, "fullName"),
    email: readString(formData, "email"),
    phone: readString(formData, "phone"),
    phoneCountry: readString(formData, "phoneCountry"),
    countryCode: readString(formData, "countryCode"),
    candidateType: readString(formData, "candidateType"),
    schoolName: readString(formData, "schoolName"),
    password: readString(formData, "password"),
    confirmPassword: readString(formData, "confirmPassword"),
  });

  if (!parsed.success) {
    return {
      error: "formInvalid",
      fieldErrors: formFieldErrors(parsed.error),
    };
  }

  const supabase = await createSupabaseServerClient();
  const env = getPublicEnv();
  await clearRecoveryIntent();
  const { error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      emailRedirectTo: `${env.NEXT_PUBLIC_APP_URL}${authRoutes.callback}`,
      data: studentSignupMetadata(parsed.data),
    },
  });

  if (error) {
    logAuthEvent("register_failed", { code: error.code ?? "register_failed" });
    const message = getAuthErrorMessage(error);
    return { error: message === "invalid" ? "unknown" : message };
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    const lookup = await resolveAppProfile(supabase, user);

    if (lookup.status !== "found") {
      logAuthEvent("register_profile_unresolved", { code: lookup.status === "error" ? lookup.code : "missing" });
      return { error: "registerProfileMissing" };
    }

    redirect(getPostAuthPath(lookup.profile.role));
  }

  redirect(authRoutes.checkEmail);
}

export async function loginAction(
  _previous: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const parsed = loginSchema.safeParse({
    email: readString(formData, "email"),
    password: readString(formData, "password"),
    next: readString(formData, "next"),
  });

  if (!parsed.success) {
    return {
      error: "loginInvalid",
      fieldErrors: formFieldErrors(parsed.error),
    };
  }

  const result = await signInForPortal({
    expectedRole: "student",
    email: parsed.data.email,
    password: parsed.data.password,
    next: parsed.data.next,
  });

  if ("redirectTo" in result) {
    redirect(result.redirectTo);
  }

  return result;
}

export async function loginAdminAction(
  _previous: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const parsed = loginSchema.safeParse({
    email: readString(formData, "email"),
    password: readString(formData, "password"),
    next: readString(formData, "next"),
  });

  if (!parsed.success) {
    return {
      error: "loginInvalid",
      fieldErrors: formFieldErrors(parsed.error),
    };
  }

  const result = await signInForPortal({
    expectedRole: "admin",
    email: parsed.data.email,
    password: parsed.data.password,
    next: parsed.data.next,
  });

  if ("redirectTo" in result) {
    redirect(result.redirectTo);
  }

  return result;
}

export async function logoutCurrentBrowserAction(formData: FormData) {
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut({ scope: "local" });
  await clearRecoveryIntent();
  redirect(portalLoginPath(readString(formData, "returnPath")));
}

export async function logoutAction() {
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut({ scope: "global" });
  await clearRecoveryIntent();
  redirect(publicRoutes.home);
}

/** Marks recovery appearance after an implicit-hash session is established in the browser. */
export async function establishRecoveryIntentAction(from?: string | null) {
  await markRecoveryIntent(parseRecoveryPortal(from) ?? "student");
}

export async function forgotPasswordAction(
  _previous: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const parsed = forgotPasswordSchema.safeParse({
    email: readString(formData, "email"),
  });

  if (!parsed.success) {
    return {
      error: "forgotEmail",
      fieldErrors: formFieldErrors(parsed.error),
    };
  }

  const portal = parseRecoveryPortal(readString(formData, "from")) ?? "student";
  const supabase = await createSupabaseServerClient();
  const env = getPublicEnv();
  await markRecoveryIntent(portal);
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: recoveryCallbackUrl(env.NEXT_PUBLIC_APP_URL, portal),
  });

  if (error) {
    const kind = getAuthErrorMessage(error);
    logAuthEvent("recovery_email_failed", { code: error.code ?? "recovery_email_failed", kind });

    if (kind === "rate_limit" || kind === "config" || kind === "connection" || kind === "pkce") {
      return { error: kind };
    }

    if (kind === "unknown") {
      return { error: "unknown" };
    }

    return { success: "resetSent" };
  }

  return {
    success: "resetSent",
  };
}

export async function resetPasswordAction(
  _previous: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const parsed = resetPasswordSchema.safeParse({
    password: readString(formData, "password"),
    confirmPassword: readString(formData, "confirmPassword"),
  });

  if (!parsed.success) {
    return {
      error: "formInvalid",
      fieldErrors: formFieldErrors(parsed.error),
    };
  }

  const intent = await readRecoveryIntent();
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!canResetPassword({ hasIntent: Boolean(intent), hasUser: Boolean(user) }) || !user || !intent) {
    return { error: "resetInvalid" };
  }

  const { error } = await supabase.auth.updateUser({
    password: parsed.data.password,
  });

  if (error) {
    const kind = getAuthErrorMessage(error);
    logAuthEvent("password_update_failed", { code: error.code ?? "password_update_failed", kind });
    return { error: kind === "credentials" ? "unknown" : kind };
  }

  const lookup = await resolveAppProfile(supabase, user);
  const loginPath = recoveryReturnLoginPath({
    role: lookup.status === "found" ? lookup.profile.role : null,
    appearancePortal: intent.portal,
  });

  await supabase.auth.signOut({ scope: "local" });
  await clearRecoveryIntent();

  return {
    success: "passwordUpdated",
    loginPath,
  };
}

export async function updateStudentProfileAction(
  _previous: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const parsed = profileSchema.safeParse({
    fullName: readString(formData, "fullName"),
    phone: readString(formData, "phone"),
    countryCode: readString(formData, "countryCode"),
    candidateType: readString(formData, "candidateType"),
    schoolName: readString(formData, "schoolName"),
  });

  if (!parsed.success) {
    return {
      error: "formInvalid",
      fieldErrors: formFieldErrors(parsed.error),
    };
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect(authRoutes.login);
  }

  const { error } = await supabase
    .from("profiles")
    .update({
      full_name: parsed.data.fullName,
      phone: parsed.data.phone,
      country_code: parsed.data.countryCode,
      candidate_type: parsed.data.candidateType,
      school_name: parsed.data.candidateType === "school" ? parsed.data.schoolName ?? null : null,
    })
    .eq("id", user.id);

  if (error) {
    return { error: "profileUpdateFailed" };
  }

  return { success: "profileUpdated" };
}
