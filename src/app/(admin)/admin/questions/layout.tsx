import type { ReactNode } from "react";

import { AdminPermissionGate } from "@/components/admin/admin-permission-gate";

export default function AdminQuestionsLayout({ children }: { children: ReactNode }) {
  return <AdminPermissionGate permission="content.view">{children}</AdminPermissionGate>;
}
