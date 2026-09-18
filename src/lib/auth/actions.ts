"use server";

import { redirect } from "next/navigation";

import { logAuthEvent } from "@/lib/auth/diagnostics";
import { getAuthErrorMessage } from "@/lib/auth/errors";
import { resolveAppProfile } from "@/lib/auth/profile";
import { clearRecoveryIntent, markRecoveryIntent } from "@/lib/auth/recovery-intent";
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
  const { error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      emailRedirectTo: `${env.NEXT_PUBLIC_APP_URL}${authRoutes.callback}`,
      data: {
        full_name: parsed.data.fullName,
        phone: parsed.data.phone,
        country_code: parsed.data.countryCode,
        candidate_type: parsed.data.candidateType,
        school_name: parsed.data.candidateType === "school" ? parsed.data.schoolName : null,
      },
    },
  });

  if (error) {
    logAuthEvent("register_failed", { code: error.code ?? "register_failed" });
    return { error: getAuthErrorMessage(error) };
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

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error) {
    logAuthEvent("login_failed", { code: error.code ?? "login_failed" });
    return { error: getAuthErrorMessage(error) };
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "sessionFailed" };
  }

  const lookup = await resolveAppProfile(supabase, user);

  if (lookup.status !== "found") {
    await supabase.auth.signOut();
    logAuthEvent("login_profile_unresolved", {
      code: lookup.status === "error" ? lookup.code : "missing",
    });
    return { error: "profileMissing" };
  }

  if (!lookup.profile.isActive) {
    await supabase.auth.signOut();
    return { error: "inactive" };
  }

  redirect(getPostAuthPath(lookup.profile.role, parsed.data.next));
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

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error) {
    logAuthEvent("admin_login_failed", { code: error.code ?? "login_failed" });
    return { error: getAuthErrorMessage(error) };
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "sessionFailed" };
  }

  const lookup = await resolveAppProfile(supabase, user);

  if (lookup.status !== "found") {
    await supabase.auth.signOut();
    logAuthEvent("admin_login_profile_unresolved", {
      code: lookup.status === "error" ? lookup.code : "missing",
    });
    return { error: "profileMissing" };
  }

  if (!lookup.profile.isActive) {
    await supabase.auth.signOut();
    return { error: "inactive" };
  }

  if (lookup.profile.role !== "admin") {
    await supabase.auth.signOut();
    logAuthEvent("admin_login_student_denied", { code: "not_admin" });
    return {
      error: "adminOnly",
      studentDenied: true,
    };
  }

  redirect(getPostAuthPath("admin", parsed.data.next));
}

export async function logoutAction() {
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut({ scope: "global" });
  redirect(publicRoutes.home);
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

  const supabase = await createSupabaseServerClient();
  const env = getPublicEnv();
  await markRecoveryIntent();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: `${env.NEXT_PUBLIC_APP_URL}${authRoutes.callback}`,
  });

  if (error) {
    logAuthEvent("recovery_email_failed", { code: error.code ?? "recovery_email_failed" });
    return { error: getAuthErrorMessage(error) };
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

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "resetInvalid" };
  }

  const { error } = await supabase.auth.updateUser({
    password: parsed.data.password,
  });

  if (error) {
    logAuthEvent("password_update_failed", { code: error.code ?? "password_update_failed" });
    return { error: getAuthErrorMessage(error) };
  }

  await clearRecoveryIntent();
  const lookup = await resolveAppProfile(supabase, user);

  return {
    success: "passwordUpdated",
    homePath: lookup.status === "found" ? getPostAuthPath(lookup.profile.role) : authRoutes.login,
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
