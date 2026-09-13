import { EmptyState } from "@/components/feedback/empty-state";

export function AdminDashboardIntro() {
  return (
    <EmptyState
      title="No operational data yet"
      description="Student counts, content status, subscriptions and payments will appear here after the database and admin workflows are implemented."
    />
  );
}
