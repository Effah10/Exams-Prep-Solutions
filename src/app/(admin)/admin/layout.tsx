import type { ReactNode } from "react";

import { AccessDenied } from "@/components/feedback/access-denied";
import { AdminSidebar } from "@/components/layouts/admin-sidebar";
import { isAdminAuth, requireAdmin } from "@/lib/auth/require-admin";
import { studentRoutes } from "@/lib/constants/routes";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const auth = await requireAdmin();

  if (!isAdminAuth(auth)) {
    return (
      <AccessDenied
        title="Admin only"
        description="This area is for administrators. If you were just promoted, log out and log in again."
        homeHref={studentRoutes.dashboard}
        homeLabel="Go to student dashboard"
      />
    );
  }

  return (
    <div className="flex min-h-full flex-col bg-background lg:flex-row">
      <AdminSidebar fullName={auth.profile.fullName} />
      <main id="main-content" tabIndex={-1} className="w-full flex-1 px-4 py-6 lg:px-8">
        <div className="mx-auto w-full max-w-6xl">{children}</div>
      </main>
    </div>
  );
}
