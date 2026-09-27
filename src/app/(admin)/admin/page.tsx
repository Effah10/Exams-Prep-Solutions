import { redirect } from "next/navigation";

import { getAdminContext } from "@/lib/admin/access";
import { adminRoutes } from "@/lib/constants/routes";

export const dynamic = "force-dynamic";

export default async function AdminIndexPage() {
  await getAdminContext();
  redirect(adminRoutes.dashboard);
}
