"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { logAuthEvent } from "@/lib/auth/diagnostics";
import { captureAuthRequest } from "@/lib/auth/auth-request";
import { rememberConfirmationEmail } from "@/lib/auth/confirmation-hint";
import { classifyAuthFailure, passwordUpdateErrorCode } from "@/lib/auth/classify-error";
import { getAuthErrorMessage } from "@/lib/auth/errors";
import { portalLoginPath, studentSignupMetadata } from "@/lib/auth/portal-policy";
import { signInForPortal } from "@/lib/auth/portal-login";
import { resolveAppProfile } from "@/lib/auth/profile";
import { requireStudent } from "@/lib/auth/require-student";
import {
  canResetPassword,
  parseRecoveryPortal,
  recoveryCallbackUrl,
  recoveryReturnLoginPath,
} from "@/lib/auth/recovery";
import { clearPasswordUpdated, clearRecoveryIntent, markPasswordUpdated, markRecoveryIntent, readPasswordUpdated, readRecoveryIntent } from "@/lib/auth/recovery-intent";
import { isSilentSignupOutcome, signupDisposition } from "@/lib/auth/register-flow";
import { getPostAuthPath } from "@/lib/auth/safe-redirect";
import { pathAfterAuth } from "@/lib/billing/pending-plan";
import { getPublicEnv } from "@/lib/env";
import { adminRoutes, authRoutes, publicRoutes, studentRoutes } from "@/lib/constants/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  forgotPasswordSchema,
  formFieldErrors,
  loginSchema,
  profileSchema,
  registerSchema,
  resetPasswordSchema,
  studentProfileHasPrivilegedTampering,
  toStudentProfileUpdateRow,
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
  const signup = await captureAuthRequest(() =>
    supabase.auth.signUp({
      email: parsed.data.email,
      password: parsed.data.password,
      options: {
        emailRedirectTo: `${env.NEXT_PUBLIC_APP_URL}${authRoutes.callback}`,
        data: studentSignupMetadata(parsed.data),
      },
    }),
  );

  if (!signup.ok) {
    logAuthEvent("register_failed", { code: signup.error.code });
    return { error: getAuthErrorMessage(signup.error) };
  }

  const { data, error } = signup.value;

  if (error) {
    if (isSilentSignupOutcome(error)) {
      await rememberConfirmationEmail(parsed.data.email);
      redirect(authRoutes.checkEmail);
    }

    const code = error.code ?? "";
    const messageText = error.message ?? "";
    if (code === "email_address_invalid" || /email address.+invalid|invalid email address/i.test(messageText)) {
      return {
        error: "forgotEmail",
        fieldErrors: { email: ["email"] },
      };
    }

    logAuthEvent("register_failed", { code: code || "register_failed" });
    const message = getAuthErrorMessage(error);
    return { error: message === "invalid" ? "unknown" : message };
  }

  const signupUser = data.user;
  const disposition = signupDisposition({
    user: signupUser,
    sessionUserId: data.session?.user?.id ?? null,
  });

  if (disposition === "await_email" || !signupUser) {
    await rememberConfirmationEmail(parsed.data.email);
    redirect(authRoutes.checkEmail);
  }

  const profileLookup = await captureAuthRequest(() => resolveAppProfile(supabase, signupUser));
  if (!profileLookup.ok) {
    logAuthEvent("register_profile_unresolved", { code: profileLookup.error.code });
    return { error: getAuthErrorMessage(profileLookup.error) };
  }
  const lookup = profileLookup.value;

  if (lookup.status !== "found") {
    logAuthEvent("register_profile_unresolved", { code: lookup.status === "error" ? lookup.code : "missing" });
    return { error: "registerProfileMissing" };
  }

  redirect(await pathAfterAuth(lookup.profile.role));
}

export async function resendConfirmationAction(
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

  const supabase = await createSupabaseServerClient();
  const env = getPublicEnv();
  const email = parsed.data.email.trim().toLowerCase();
  await rememberConfirmationEmail(email);
  const request = await captureAuthRequest(() =>
    supabase.auth.resend({
      type: "signup",
      email,
      options: {
        emailRedirectTo: `${env.NEXT_PUBLIC_APP_URL}${authRoutes.callback}`,
      },
    }),
  );
  const error = request.ok ? request.value.error : request.error;

  if (error) {
    if (isSilentSignupOutcome(error)) {
      return { success: "confirmResent" };
    }

    const kind = getAuthErrorMessage(error);
    logAuthEvent("confirmation_resend_failed", { code: error.code ?? "confirmation_resend_failed", kind });

    if (kind === "rate_limit" || kind === "email_delivery" || kind === "config" || kind === "connection") {
      return { error: kind };
    }

    if (kind === "invalid") {
      return { error: "forgotEmail", fieldErrors: { email: ["email"] } };
    }

    return { error: "unknown" };
  }

  return { success: "confirmResent" };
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

export async function logoutAdminAction() {
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut({ scope: "global" });
  await clearRecoveryIntent();
  redirect(adminRoutes.login);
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
  const request = await captureAuthRequest(() =>
    supabase.auth.resetPasswordForEmail(parsed.data.email, {
      redirectTo: recoveryCallbackUrl(env.NEXT_PUBLIC_APP_URL, portal),
    }),
  );
  const error = request.ok ? request.value.error : request.error;

  if (error) {
    const kind = getAuthErrorMessage(error);
    logAuthEvent("recovery_email_failed", { code: error.code ?? "recovery_email_failed", kind });

    if (kind === "rate_limit" || kind === "email_delivery" || kind === "config" || kind === "connection" || kind === "pkce") {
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

  const alreadyUpdated = await readPasswordUpdated();
  const intent = await readRecoveryIntent();
  const supabase = await createSupabaseServerClient();
  const currentUser = await captureAuthRequest(() => supabase.auth.getUser());
  const user = currentUser.ok ? currentUser.value.data.user : null;
  const newRecoveryAttempt = Boolean(intent && user);

  if (alreadyUpdated && !newRecoveryAttempt) {
    return {
      success: "passwordUpdated",
      loginPath: recoveryReturnLoginPath({ appearancePortal: alreadyUpdated }),
    };
  }

  if (alreadyUpdated) {
    await clearPasswordUpdated();
  }

  if (!currentUser.ok) {
    return { error: getAuthErrorMessage(currentUser.error) };
  }

  if (!canResetPassword({ hasIntent: Boolean(intent), hasUser: Boolean(user) }) || !user || !intent) {
    return { error: "resetInvalid" };
  }

  const request = await captureAuthRequest(() =>
    supabase.auth.updateUser({
      password: parsed.data.password,
    }),
  );
  const error = request.ok ? request.value.error : request.error;

  if (error) {
    const kind = classifyAuthFailure(error);
    logAuthEvent("password_update_failed", { code: error.code ?? "password_update_failed", kind });
    return { error: passwordUpdateErrorCode(kind) };
  }

  const profileLookup = await captureAuthRequest(() => resolveAppProfile(supabase, user));
  const lookup = profileLookup.ok ? profileLookup.value : { status: "error" as const, code: profileLookup.error.code };
  const loginPath = recoveryReturnLoginPath({
    role: lookup.status === "found" ? lookup.profile.role : null,
    appearancePortal: intent.portal,
  });

  await markPasswordUpdated(intent.portal);
  try {
    await supabase.auth.signOut({ scope: "local" });
    await clearRecoveryIntent();
  } catch {
    logAuthEvent("password_update_cleanup_failed", { code: "cleanup_failed" });
  }

  return {
    success: "passwordUpdated",
    loginPath,
  };
}

export async function updateStudentProfileAction(
  _previous: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  if (studentProfileHasPrivilegedTampering(formData)) {
    return { error: "permission" };
  }

  const parsed = profileSchema.safeParse({
    fullName: readString(formData, "fullName"),
    phone: readString(formData, "phone"),
    phoneCountry: readString(formData, "phoneCountry"),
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

  const { profile } = await requireStudent();
  const supabase = await createSupabaseServerClient();

  const { error } = await supabase
    .from("profiles")
    .update(toStudentProfileUpdateRow(parsed.data))
    .eq("id", profile.id);

  if (error) {
    return { error: "profileUpdateFailed" };
  }

  revalidatePath(studentRoutes.settings);
  revalidatePath("/student", "layout");

  return { success: "profileUpdated" };
}

/** Starts the existing email recovery flow for the signed-in student only. */
export async function requestStudentPasswordResetAction(): Promise<AuthFormState> {
  const supabase = await createSupabaseServerClient();
  const currentUser = await captureAuthRequest(() => supabase.auth.getUser());
  if (!currentUser.ok) {
    return { error: getAuthErrorMessage(currentUser.error) };
  }
  const { user } = currentUser.value.data;

  if (!user?.email) {
    redirect(authRoutes.login);
  }

  const profileLookup = await captureAuthRequest(() => resolveAppProfile(supabase, user));
  if (!profileLookup.ok) {
    return { error: getAuthErrorMessage(profileLookup.error) };
  }
  const lookup = profileLookup.value;
  if (lookup.status !== "found" || lookup.profile.role !== "student" || !lookup.profile.isActive) {
    return { error: "permission" };
  }

  const env = getPublicEnv();
  const email = user.email;
  await markRecoveryIntent("student");
  const request = await captureAuthRequest(() =>
    supabase.auth.resetPasswordForEmail(email, {
      redirectTo: recoveryCallbackUrl(env.NEXT_PUBLIC_APP_URL, "student"),
    }),
  );
  const error = request.ok ? request.value.error : request.error;

  if (error) {
    const kind = getAuthErrorMessage(error);
    logAuthEvent("recovery_email_failed", { code: error.code ?? "recovery_email_failed", kind });
    if (kind === "rate_limit" || kind === "email_delivery" || kind === "config" || kind === "connection" || kind === "pkce") {
      return { error: kind };
    }
    if (kind === "unknown") {
      return { error: "unknown" };
    }
  }

  return { success: "resetSent" };
}
