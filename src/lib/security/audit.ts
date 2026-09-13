import "server-only";

export type AuditAction = {
  adminId: string;
  action: string;
  entityType: string;
  entityId?: string;
  metadata?: Record<string, unknown>;
};

export async function writeAuditLog(action: AuditAction): Promise<void> {
  void action;
  throw new Error("Audit logging will be implemented with the database stage.");
}
