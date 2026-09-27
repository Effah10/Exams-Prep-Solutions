import type { ReactNode } from "react";

import { AdminPermissionGate } from "@/components/admin/admin-permission-gate";

export default function AdminSupportLayout({ children }: { children: ReactNode }) {
  return <AdminPermissionGate permission="support.view">{children}</AdminPermissionGate>;
}
