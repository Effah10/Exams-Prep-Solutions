"use server";

import { requireAdminPermission } from "@/lib/admin/access";
import { fulfilPaymentReference } from "@/lib/billing/fulfil";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function adminCheckPaymentStatusAction(reference: string) {
  const gate = await requireAdminPermission("payments.view");
  if (!gate.ok) return { ok: false, status: "forbidden" };
  const admin = createSupabaseAdminClient();
  const { data } = await admin.from("payments").select("id, reference, status, environment").eq("reference", reference).maybeSingle();
  if (!data) return { ok: false, status: "missing" };
  const audit = await admin.from("admin_audit_logs").insert({
    admin_id: gate.auth.user.id,
    action: "payment_reconciliation_requested",
    entity_type: "payment",
    entity_id: data.id,
    metadata: { environment: data.environment, previous_status: data.status },
  });
  if (audit.error) return { ok: false, status: "audit_failed" };
  return fulfilPaymentReference(reference, "reconcile");
}
