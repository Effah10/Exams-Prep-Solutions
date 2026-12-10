"use server";

import { requireAdminPermission } from "@/lib/admin/access";
import { fulfilPaymentReference } from "@/lib/billing/fulfil";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function adminCheckPaymentStatusAction(reference: string) {
  const gate = await requireAdminPermission("payments.view");
  if (!gate.ok) return { ok: false, status: "forbidden" };
  const admin = createSupabaseAdminClient();
  const { data } = await admin.from("payments").select("reference, status").eq("reference", reference).maybeSingle();
  if (!data) return { ok: false, status: "missing" };
  return fulfilPaymentReference(reference, "reconcile");
}
