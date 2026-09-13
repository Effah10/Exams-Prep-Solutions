import type { Metadata } from "next";

import { AdminDashboardIntro } from "@/components/admin/dashboard-intro";

export const metadata: Metadata = {
  title: "Admin overview",
};

export default function AdminDashboardPage() {
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">Overview</h1>
        <p className="mt-2 text-sm leading-6 text-muted">
          This workspace will later show content readiness, student activity,
          subscriptions and support volume. Charts are not added until real
          operational data is available.
        </p>
      </div>
      <AdminDashboardIntro />
    </div>
  );
}
