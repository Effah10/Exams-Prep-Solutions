"use server";

import { redirect } from "next/navigation";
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
  const id = read(formData, "id");
  const code = read(formData, "code");
  const name = read(formData, "name");
  const discountType = read(formData, "discountType") === "fixed" ? "fixed" : "percent";
  const plans = ["weekly", "monthly", "yearly"].filter((plan) => formData.get(`plan_${plan}`) === "on");
  const percent = Number(read(formData, "percentOff"));
  const amount = Number(read(formData, "amountOffGhs"));
  const starts = read(formData, "startsAt");
  const ends = read(formData, "endsAt");
  const startsAt = starts ? Date.parse(starts + "Z") : Date.now();
  const endsAt = ends ? Date.parse(ends + "Z") : null;
  const usageLimit = read(formData, "usageLimit") ? Number(read(formData, "usageLimit")) : null;
  const perStudentLimit = read(formData, "perStudentLimit") ? Number(read(formData, "perStudentLimit")) : null;
  const validLimit = (value: number | null) => value === null || (Number.isInteger(value) && value > 0 && value <= 2147483647);
  if ((!id && !code) || !name || plans.length === 0 || !Number.isFinite(startsAt) ||
      (endsAt !== null && (!Number.isFinite(endsAt) || endsAt <= startsAt)) ||
      !validLimit(usageLimit) || !validLimit(perStudentLimit) ||
      (discountType === "percent" ? !(percent > 0 && percent <= 100) : !(amount >= 0.01 && amount <= 21474836.47))) {
    redirect("/admin/promotions?notice=invalid" + (id ? "&edit=" + encodeURIComponent(id) : ""));
  }

  const admin = createSupabaseAdminClient();
  const values = {
    name,
    discount_type: discountType,
    percent_off: discountType === "percent" ? percent : null,
    amount_off_pesewas: discountType === "fixed" ? ghsToPesewas(amount) : null,
    eligible_plans: plans,
    starts_at: new Date(startsAt).toISOString(),
    ends_at: endsAt === null ? null : new Date(endsAt).toISOString(),
    usage_limit: usageLimit,
    per_student_limit: perStudentLimit,
  };
  const mutation = id
    ? admin.from("promotion_campaigns").update(values).eq("id", id)
    : admin.from("promotion_campaigns").insert({ ...values, code, status: "active", created_by: gate.auth.profile.id });
  const { data, error } = await mutation.select("id, code").single();

  if (error || !data) redirect("/admin/promotions?notice=failed" + (id ? "&edit=" + encodeURIComponent(id) : ""));
  await writeAuditLog({
    adminId: gate.auth.profile.id,
    action: id ? "update_promotion" : "create_promotion",
    entityType: "promotion_campaign",
    entityId: data.id,
    metadata: { code: data.code.toLowerCase(), discountType },
  });
  revalidatePath("/admin/promotions");
  redirect("/admin/promotions?notice=saved");
}

export async function updatePromotionStatusAction(formData: FormData) {
  const gate = await requireAdminPermission("payments.view");
  if (!gate.ok) return;
  const id = read(formData, "id");
  const status = read(formData, "status");
  if (!id || !["active", "paused", "expired"].includes(status)) return;
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.from("promotion_campaigns").update({ status }).eq("id", id).select("id").maybeSingle();
  if (error || !data) redirect("/admin/promotions?notice=failed");
  await writeAuditLog({
    adminId: gate.auth.profile.id,
    action: status === "paused" ? "pause_promotion" : status === "expired" ? "expire_promotion" : "activate_promotion",
    entityType: "promotion_campaign",
    entityId: id,
    metadata: { status },
  });
  revalidatePath("/admin/promotions");
  redirect("/admin/promotions?notice=saved");
}
