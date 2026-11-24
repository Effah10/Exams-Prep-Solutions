import type { ReactNode } from "react";

import { AdminAccessState } from "@/components/admin/admin-access-state";
import { requireAdminPermission, type AdminGatePermission } from "@/lib/admin/access";

/** Page-level gate. Data reads are separately limited by RLS and RPC checks. */
export async function AdminPermissionGate({
  permission,
  children,
}: {
  permission: AdminGatePermission;
  children: ReactNode;
}) {
  const gate = await requireAdminPermission(permission);
  if (!gate.ok) {
    return gate.reason === "denied" ? null : <AdminAccessState state="forbidden" />;
  }
  return <>{children}</>;
}
