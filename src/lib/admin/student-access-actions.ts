"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdminPermission } from "@/lib/admin/access";
import { adminRoutes } from "@/lib/constants/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const schema=z.object({studentId:z.string().uuid(),action:z.enum(["assign","extend","revoke"]),planId:z.string().uuid().nullable(),expiresAt:z.string().datetime({offset:true}).nullable(),reason:z.string().trim().min(5).max(500),requestId:z.string().uuid()});
export type StudentAccessActionResult={ok:true}|{ok:false;error:"forbidden"|"invalid"|"provider_managed"|"current_exists"|"manual_missing"|"plan_mismatch"|"extension_required"|"failed"};

export async function manageStudentAccessAction(input:z.input<typeof schema>):Promise<StudentAccessActionResult>{
  const gate=await requireAdminPermission("subscriptions.manage");if(!gate.ok)return{ok:false,error:"forbidden"};
  const parsed=schema.safeParse(input);if(!parsed.success)return{ok:false,error:"invalid"};
  const s=await createSupabaseServerClient();const {error}=await s.rpc("admin_manage_student_access",{
    p_student_id:parsed.data.studentId,p_action:parsed.data.action,p_plan_id:parsed.data.planId,
    p_expires_at:parsed.data.expiresAt,p_reason:parsed.data.reason,p_request_id:parsed.data.requestId,
  });
  if(error){const m=error.message;return{ok:false,error:m.includes("ACCESS_PROVIDER_MANAGED")?"provider_managed":m.includes("ACCESS_CURRENT_EXISTS")?"current_exists":m.includes("ACCESS_MANUAL_NOT_FOUND")?"manual_missing":m.includes("ACCESS_EXTEND_PLAN_MISMATCH")?"plan_mismatch":m.includes("ACCESS_EXTENSION_REQUIRED")?"extension_required":error.code==="22023"||m.includes("ACCESS_BAD_REQUEST")?"invalid":"failed"};}
  revalidatePath(`${adminRoutes.students}/${parsed.data.studentId}`);revalidatePath(adminRoutes.students);revalidatePath("/student/dashboard");
  return{ok:true};
}
