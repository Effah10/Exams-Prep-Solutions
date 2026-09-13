import { EmptyState } from "@/components/feedback/empty-state";

export function StudentDashboardIntro() {
  return (
    <EmptyState
      title="No student data yet"
      description="Practice sessions, mock attempts, results and recommendations will appear here after authentication, content and the exam engine are connected."
    />
  );
}
