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
      error: "Please correct the highlighted fields.",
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
      return { error: "Your account was created, but the profile could not be loaded. Try logging in." };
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
      error: "Enter a valid email and password.",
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
    return { error: "We could not start your session. Try again." };
  }

  const lookup = await resolveAppProfile(supabase, user);

  if (lookup.status !== "found") {
    await supabase.auth.signOut();
    logAuthEvent("login_profile_unresolved", {
      code: lookup.status === "error" ? lookup.code : "missing",
    });
    return { error: "Your profile could not be loaded. Contact support if this continues." };
  }

  if (!lookup.profile.isActive) {
    await supabase.auth.signOut();
    return { error: "This account is inactive. Contact support if you need it restored." };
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
      error: "Enter a valid email and password.",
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
    return { error: "We could not start your session. Try again." };
  }

  const lookup = await resolveAppProfile(supabase, user);

  if (lookup.status !== "found") {
    await supabase.auth.signOut();
    logAuthEvent("admin_login_profile_unresolved", {
      code: lookup.status === "error" ? lookup.code : "missing",
    });
    return { error: "Your profile could not be loaded. Contact support if this continues." };
  }

  if (!lookup.profile.isActive) {
    await supabase.auth.signOut();
    return { error: "This account is inactive. Contact support if you need it restored." };
  }

  if (lookup.profile.role !== "admin") {
    await supabase.auth.signOut();
    logAuthEvent("admin_login_student_denied", { code: "not_admin" });
    return {
      error: "This login is for administrators only. Use the student login if you have a student account.",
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
      error: "Enter the email address for your account.",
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
    success: "If an account exists for that email, a reset link has been sent.",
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
      error: "Please correct the highlighted fields.",
      fieldErrors: formFieldErrors(parsed.error),
    };
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "This reset link is invalid or has expired. Request a new one." };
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
    success: "Your password has been updated. Use this password the next time you log in.",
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
      error: "Please correct the highlighted fields.",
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
    return { error: "Your profile could not be updated. Try again." };
  }

  return { success: "Your profile has been updated." };
}
