"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireStudent } from "@/lib/auth/require-student";
import { studentRoutes } from "@/lib/constants/routes";
import {
  loadStudentAvatarPath,
  removeStudentAvatar,
  uploadStudentAvatar,
} from "@/lib/student/avatar/storage";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { AuthFormState } from "@/lib/validators/auth";

export async function uploadStudentAvatarAction(formData: FormData): Promise<AuthFormState> {
  const { profile } = await requireStudent();
  const file = formData.get("avatar");
  if (!(file instanceof File) || file.size === 0) {
    return { error: "avatar_required" };
  }

  const supabase = await createSupabaseServerClient();
  const current = await loadStudentAvatarPath(supabase, profile.id);
  if (current.status === "unavailable") {
    return { error: "avatar_unavailable" };
  }
  if (current.status === "error") {
    return { error: "avatar_save_failed" };
  }

  const result = await uploadStudentAvatar(supabase, profile.id, file, current.path);

  if (result.status !== "ok") {
    return { error: result.code };
  }

  revalidatePath(studentRoutes.settings);
  revalidatePath("/student", "layout");
  return { success: "avatarUpdated" };
}

export async function removeStudentAvatarAction(): Promise<AuthFormState> {
  const { profile } = await requireStudent();
  const supabase = await createSupabaseServerClient();
  const current = await loadStudentAvatarPath(supabase, profile.id);
  if (current.status === "unavailable") {
    return { error: "avatar_unavailable" };
  }
  if (current.status === "error") {
    return { error: "avatar_save_failed" };
  }

  const result = await removeStudentAvatar(supabase, profile.id, current.path);

  if (result.status !== "ok") {
    return { error: result.code };
  }

  revalidatePath(studentRoutes.settings);
  revalidatePath("/student", "layout");
  return { success: "avatarRemoved" };
}

export async function requireStudentOrRedirect() {
  try {
    return await requireStudent();
  } catch {
    redirect("/login");
  }
}
