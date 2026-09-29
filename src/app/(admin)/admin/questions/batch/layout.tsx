import type { ReactNode } from "react";

import { AdminPermissionGate } from "@/components/admin/admin-permission-gate";

export default function AdminQuestionBatchLayout({ children }: { children: ReactNode }) {
  return <AdminPermissionGate permission="content.edit">{children}</AdminPermissionGate>;
}
