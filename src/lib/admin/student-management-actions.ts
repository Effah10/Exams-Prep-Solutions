"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getAdminContext, requireAdminPermission } from "@/lib/admin/access";
import { isCountryCode } from "@/lib/constants/countries";
import { adminRoutes } from "@/lib/constants/routes";
import { parseRegisterPhone } from "@/lib/phone/parse";
import { STUDENT_AVATAR_BUCKET, isOwnedAvatarPath } from "@/lib/student/avatar/constants";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { CANDIDATE_TYPES } from "@/types";

export type StudentManagementError =
  | "forbidden"
  | "invalid"
  | "phone"
  | "school"
  | "not_found"
  | "still_active"
  | "confirmation"
  | "has_history"
  | "failed";
export type StudentManagementResult = { ok: true; changed: boolean } | { ok: false; error: StudentManagementError };

const reason = z.string().trim().min(5).max(500);

const profileInput = z.object({
  studentId: z.string().uuid(),
  fullName: z.string().trim().min(2).max(80),
  keepPhone: z.boolean(),
  phone: z.string().max(40),
  phoneCountry: z.string().max(4),
  countryCode: z.string().refine(isCountryCode),
  candidateType: z.enum(CANDIDATE_TYPES),
  schoolName: z.string().trim().max(200),
});

const statusInput = z.object({ studentId: z.string().uuid(), active: z.boolean(), reason });
const deleteInput = z.object({ studentId: z.string().uuid(), confirmEmail: z.string().trim().min(3).max(320), reason });

function mapError(error: { code?: string | null; message: string }): StudentManagementError {
  const m = error.message;
  if (error.code === "42501" || m.includes("ADMIN_FORBIDDEN")) return "forbidden";
  if (error.code === "P0002" || m.includes("ADMIN_STUDENT_NOT_FOUND")) return "not_found";
  if (m.includes("STUDENT_DELETE_ACTIVE")) return "still_active";
  if (m.includes("STUDENT_DELETE_CONFIRMATION")) return "confirmation";
  if (m.includes("STUDENT_DELETE_HAS_HISTORY") || error.code === "23503") return "has_history";
  if (error.code === "22023" || m.includes("ADMIN_BAD_REQUEST")) return "invalid";
  return "failed";
}

function revalidateStudent(studentId: string) {
  revalidatePath(`${adminRoutes.students}/${studentId}`);
  revalidatePath(adminRoutes.students);
}

export async function updateStudentProfileAction(input: z.input<typeof profileInput>): Promise<StudentManagementResult> {
  const gate = await requireAdminPermission("students.manage");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  const parsed = profileInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const value = parsed.data;

  const school = value.candidateType === "school" ? value.schoolName : "";
  if (value.candidateType === "school" && !school) return { ok: false, error: "school" };

  let phone: string | null = null;
  if (!value.keepPhone && value.phone.trim()) {
    const result = parseRegisterPhone(value.phone, value.phoneCountry);
    if (!result.ok) return { ok: false, error: "phone" };
    phone = result.e164;
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_update_student_profile", {
    p_student_id: value.studentId,
    p_full_name: value.fullName,
    p_phone: phone,
    p_country_code: value.countryCode,
    p_candidate_type: value.candidateType,
    p_school_name: school || null,
    p_keep_phone: value.keepPhone,
  });
  if (error) return { ok: false, error: mapError(error) };
  const changed = Array.isArray((data as { changed?: unknown } | null)?.changed) && ((data as { changed: unknown[] }).changed.length > 0);
  if (changed) {
    revalidateStudent(value.studentId);
    revalidatePath("/student", "layout");
  }
  return { ok: true, changed };
}

export async function setStudentActiveAction(input: z.input<typeof statusInput>): Promise<StudentManagementResult> {
  const gate = await requireAdminPermission("students.manage");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  const parsed = statusInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_set_student_active", {
    p_student_id: parsed.data.studentId,
    p_active: parsed.data.active,
    p_reason: parsed.data.reason,
  });
  if (error) return { ok: false, error: mapError(error) };
  revalidateStudent(parsed.data.studentId);
  return { ok: true, changed: (data as { changed?: unknown } | null)?.changed === true };
}

export async function deleteStudentAction(input: z.input<typeof deleteInput>): Promise<StudentManagementResult> {
  const context = await getAdminContext();
  if (context.state !== "ok" || context.access.status !== "active" || context.access.level !== "super_admin") {
    return { ok: false, error: "forbidden" };
  }
  const parsed = deleteInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_delete_student", {
    p_student_id: parsed.data.studentId,
    p_confirm_email: parsed.data.confirmEmail,
    p_reason: parsed.data.reason,
  });
  if (error) return { ok: false, error: mapError(error) };

  const avatarPath = (data as { avatarPath?: unknown } | null)?.avatarPath;
  if (typeof avatarPath === "string" && isOwnedAvatarPath(parsed.data.studentId, avatarPath)) {
    try {
      await createSupabaseAdminClient().storage.from(STUDENT_AVATAR_BUCKET).remove([avatarPath]);
    } catch {
      // The account is already gone; an orphaned private image is harmless and can be swept later.
    }
  }
  revalidatePath(adminRoutes.students);
  return { ok: true, changed: true };
}
