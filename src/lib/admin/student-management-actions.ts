"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getAdminContext, requireAdminPermission } from "@/lib/admin/access";
import { runStudentDeletion, type StudentDeletionResult } from "@/lib/admin/student-deletion";
import { mapStudentManagementError, type StudentManagementError } from "@/lib/admin/student-management-errors";
import { isCountryCode } from "@/lib/constants/countries";
import { adminRoutes } from "@/lib/constants/routes";
import { parseRegisterPhone } from "@/lib/phone/parse";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { CANDIDATE_TYPES } from "@/types";

export type { StudentManagementError } from "@/lib/admin/student-management-errors";
export type { StudentDeletionResult } from "@/lib/admin/student-deletion";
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
  return mapStudentManagementError(error);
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

export async function deleteStudentAction(input: z.input<typeof deleteInput>): Promise<StudentDeletionResult> {
  const context = await getAdminContext();
  if (context.state !== "ok" || context.access.status !== "active" || context.access.level !== "super_admin") {
    return { ok: false, error: "forbidden", diagnostic: null };
  }
  const parsed = deleteInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", diagnostic: null };

  const supabase = await createSupabaseServerClient();
  const admin = createSupabaseAdminClient();
  const operationId = crypto.randomUUID();
  const result = await runStudentDeletion({
    studentId: parsed.data.studentId,
    admin,
    operationId,
    prepare: async () => {
      const { data, error } = await supabase.rpc("admin_prepare_student_deletion", {
        p_student_id: parsed.data.studentId,
        p_confirm_email: parsed.data.confirmEmail,
        p_reason: parsed.data.reason,
        p_operation_id: operationId,
      });
      return { data, error };
    },
    recover: async (attempt, diagnostic) => {
      const { data, error } = await supabase.rpc("admin_cancel_student_deletion", {
        p_student_id: parsed.data.studentId,
        p_confirm_email: parsed.data.confirmEmail,
        p_operation_id: operationId,
        p_attempt_no: attempt,
        p_failure: diagnostic,
      });
      return { data, error };
    },
    markUncertain: async (attempt, diagnostic) => {
      const { data, error } = await supabase.rpc("admin_mark_student_deletion_uncertain", {
        p_student_id: parsed.data.studentId,
        p_confirm_email: parsed.data.confirmEmail,
        p_operation_id: operationId,
        p_attempt_no: attempt,
        p_failure: diagnostic,
      });
      return { data, error };
    },
    finish: async (attempt) => {
      const { data, error } = await supabase.rpc("admin_finish_student_deletion", {
        p_student_id: parsed.data.studentId,
        p_confirm_email: parsed.data.confirmEmail,
        p_operation_id: operationId,
        p_attempt_no: attempt,
      });
      return { data, error };
    },
  });
  if (!result.ok) {
    console.error("student deletion stopped", {
      diagnostic: result.diagnostic,
      recovery: result.recovery,
      recoveryDiagnostic: result.recoveryDiagnostic,
    });
    return result;
  }
  if (result.storageCleanup === "failed") {
    console.error("student avatar removal failed", { message: result.storageMessage });
    return result;
  }
  revalidateStudent(parsed.data.studentId);
  return result;
}
