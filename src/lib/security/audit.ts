import "server-only";

import { isImportHarnessActive, loadHarnessDb } from "@/lib/import/harness-loader";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export type AuditAction = {
  adminId: string;
  action: string;
  entityType: string;
  entityId?: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string;
};

export async function writeAuditLog(action: AuditAction): Promise<void> {
  if (isImportHarnessActive()) {
    const { harnessWriteAuditLog } = await loadHarnessDb();
    await harnessWriteAuditLog(action);
    return;
  }
  const admin = createSupabaseAdminClient();
  const { error } = await admin.from("admin_audit_logs").insert({
    admin_id: action.adminId,
    action: action.action,
    entity_type: action.entityType,
    entity_id: action.entityId ?? null,
    metadata: action.metadata ?? {},
    ip_address: action.ipAddress ?? null,
  });

  if (error) {
    throw new Error("The admin audit log could not be written.");
  }
}
