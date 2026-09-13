import type { ReactNode } from "react";

import { AdminSidebar } from "@/components/layouts/admin-sidebar";

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-col bg-background lg:flex-row">
      <AdminSidebar />
      <main id="main-content" tabIndex={-1} className="w-full flex-1 px-4 py-6 lg:px-8">
        {children}
      </main>
    </div>
  );
}
