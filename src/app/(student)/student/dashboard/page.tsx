import type { Metadata } from "next";

import { StudentDashboardIntro } from "@/components/student/dashboard-intro";

export const metadata: Metadata = {
  title: "Student dashboard",
};

export default function StudentDashboardPage() {
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">Dashboard</h1>
        <p className="mt-2 text-sm leading-6 text-muted">
          Your practice, mocks, progress and AI support will be shown here. No
          sample results are displayed until real attempts exist.
        </p>
      </div>
      <StudentDashboardIntro />
    </div>
  );
}
