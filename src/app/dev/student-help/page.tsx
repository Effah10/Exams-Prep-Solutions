import { notFound } from "next/navigation";

import { StudentHelpView } from "@/components/student/help/student-help-view";
import { TicketConversationView } from "@/components/student/help/ticket-conversation-view";
import { TicketCreateForm } from "@/components/student/help/ticket-create-form";
import { StudentShell } from "@/components/student/student-shell";
import type { StudentTicketDetail, StudentTicketListResult } from "@/lib/support/ticket-queries";
import { emptyOnboardingRecord } from "@/lib/student/tours/dashboard-tour";

/**
 * Development-only Help & Support fixture (no auth / no DB writes).
 * Distinguishes UI layout from live ticket persistence on /student/help.
 */
export default async function StudentHelpDevPreview({
  searchParams,
}: {
  searchParams: Promise<{ theme?: string; view?: string }>;
}) {
  if (process.env.NODE_ENV === "production") {
    notFound();
  }

  const params = await searchParams;
  const theme = params.theme === "dark" ? "dark" : "light";
  const view = params.view ?? "home";

  return (
    <StudentShell
      fullName="Kwame Effah Adu"
      userId="00000000-0000-4000-8000-000000000099"
      theme={theme}
      onboarding={emptyOnboardingRecord("00000000-0000-4000-8000-000000000099")}
      avatarUrl={null}
    >
      {view === "new" ? (
        <TicketCreateForm fullName="Kwame Effah Adu" email="kwame.fixture@example.com" />
      ) : view === "ticket" ? (
        <TicketConversationView ticket={FIXTURE_TICKET} />
      ) : (
        <StudentHelpView tickets={FIXTURE_LIST} />
      )}
    </StudentShell>
  );
}

const FIXTURE_LIST: StudentTicketListResult = {
  items: [
    {
      id: "11111111-1111-4111-8111-111111111101",
      reference: "EPS-T-A1B2C3D4",
      subject: "Profile photo will not save",
      category: "technical",
      status: "waiting",
      updatedAt: "2026-09-23T10:15:00.000Z",
      createdAt: "2026-09-22T08:00:00.000Z",
    },
    {
      id: "11111111-1111-4111-8111-111111111102",
      reference: "EPS-T-E5F6G7H8",
      subject: "Question about shared Ghana catalogue",
      category: "content",
      status: "open",
      updatedAt: "2026-09-21T16:40:00.000Z",
      createdAt: "2026-09-21T16:40:00.000Z",
    },
  ],
  total: 2,
  page: 1,
  pageSize: 10,
  status: "all",
  error: null,
};

const FIXTURE_TICKET: StudentTicketDetail = {
  id: "11111111-1111-4111-8111-111111111101",
  reference: "EPS-T-A1B2C3D4",
  subject: "Profile photo will not save",
  category: "technical",
  status: "waiting",
  updatedAt: "2026-09-23T10:15:00.000Z",
  createdAt: "2026-09-22T08:00:00.000Z",
  description:
    "I selected a JPG under 5 MB in Settings, cropped it, and tapped Save photo. The dialog stayed on Saving and never finished.",
  messages: [
    {
      id: "description:11111111-1111-4111-8111-111111111101",
      body: "I selected a JPG under 5 MB in Settings, cropped it, and tapped Save photo. The dialog stayed on Saving and never finished.",
      createdAt: "2026-09-22T08:00:00.000Z",
      author: "you",
      kind: "description",
    },
    {
      id: "22222222-2222-4222-8222-222222222201",
      body: "Thanks for reporting this. Which browser and device are you using, and does the same file upload after a refresh?",
      createdAt: "2026-09-22T12:30:00.000Z",
      author: "support",
      kind: "reply",
    },
    {
      id: "22222222-2222-4222-8222-222222222202",
      body: "Chrome on Windows 11. I refreshed once and tried again with the same file.",
      createdAt: "2026-09-23T10:15:00.000Z",
      author: "you",
      kind: "reply",
    },
  ],
};
