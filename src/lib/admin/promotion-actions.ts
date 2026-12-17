"use server";

import { revalidatePath } from "next/cache";

import { requireAdminPermission } from "@/lib/admin/access";
import { writeAuditLog } from "@/lib/security/audit";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { ghsToPesewas } from "@/lib/billing/money";

function read(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

export async function createPromotionAction(formData: FormData) {
  const gate = await requireAdminPermission("payments.view");
  if (!gate.ok) return;
  const code = read(formData, "code");
  const name = read(formData, "name");
  const discountType = read(formData, "discountType") === "fixed" ? "fixed" : "percent";
  const plans = ["weekly", "monthly", "yearly"].filter((plan) => formData.get(`plan_${plan}`) === "on");
  if (!code || !name || plans.length === 0) return;

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("promotion_campaigns")
    .insert({
      name,
      code,
      discount_type: discountType,
      percent_off: discountType === "percent" ? Number(read(formData, "percentOff")) : null,
      amount_off_pesewas: discountType === "fixed" ? ghsToPesewas(Number(read(formData, "amountOffGhs"))) : null,
      eligible_plans: plans,
      starts_at: read(formData, "startsAt") || new Date().toISOString(),
      ends_at: read(formData, "endsAt") || null,
      usage_limit: read(formData, "usageLimit") ? Number(read(formData, "usageLimit")) : null,
      per_student_limit: read(formData, "perStudentLimit") ? Number(read(formData, "perStudentLimit")) : null,
      status: "active",
      created_by: gate.auth.profile.id,
    })
    .select("id")
    .single();

  if (error || !data) return;
  await writeAuditLog({
    adminId: gate.auth.profile.id,
    action: "create_promotion",
    entityType: "promotion_campaign",
    entityId: data.id,
    metadata: { code: code.toLowerCase(), discountType },
  });
  revalidatePath("/admin/promotions");
}

export async function updatePromotionStatusAction(formData: FormData) {
  const gate = await requireAdminPermission("payments.view");
  if (!gate.ok) return;
  const id = read(formData, "id");
  const status = read(formData, "status");
  if (!id || !["active", "paused", "expired"].includes(status)) return;
  const admin = createSupabaseAdminClient();
  await admin.from("promotion_campaigns").update({ status }).eq("id", id);
  await writeAuditLog({
    adminId: gate.auth.profile.id,
    action: status === "paused" ? "pause_promotion" : status === "expired" ? "expire_promotion" : "activate_promotion",
    entityType: "promotion_campaign",
    entityId: id,
    metadata: { status },
  });
  revalidatePath("/admin/promotions");
}
