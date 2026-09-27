import type { ReactNode } from "react";

import { AdminAccessState } from "@/components/admin/admin-access-state";
import { requireAdminPermission } from "@/lib/admin/access";
import type { AdminPermission } from "@/lib/admin/permissions";

/** Page-level gate. Data reads are separately limited by RLS and RPC checks. */
export async function AdminPermissionGate({
  permission,
  children,
}: {
  permission: AdminPermission | "team";
  children: ReactNode;
}) {
  const gate = await requireAdminPermission(permission);
  if (!gate.ok) {
    return gate.reason === "denied" ? null : <AdminAccessState state="forbidden" />;
  }
  return <>{children}</>;
}
