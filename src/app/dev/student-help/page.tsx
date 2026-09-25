import { notFound } from "next/navigation";

import { StudentHelpCentreView } from "@/components/student/help/student-help-view";
import { StudentTicketsView } from "@/components/student/help/student-tickets-view";
import { TicketConversationView } from "@/components/student/help/ticket-conversation-view";
import { TicketCreateForm } from "@/components/student/help/ticket-create-form";
import { StudentShell } from "@/components/student/student-shell";
import type { StudentTicketDetail, StudentTicketListResult } from "@/lib/support/ticket-queries";
import { emptyOnboardingRecord } from "@/lib/student/tours/dashboard-tour";

/**
 * Development-only Help & Support fixture (no auth / no DB writes).
 * Distinguishes UI layout from live ticket persistence on /student/help.
 *
 * Views: home | tickets | ticket | new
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
      unreadTicketCount={2}
    >
      {view === "new" ? (
        <TicketCreateForm fullName="Kwame Effah Adu" email="kwame.fixture@example.com" />
      ) : view === "ticket" ? (
        <TicketConversationView ticket={FIXTURE_TICKET} />
      ) : view === "tickets" ? (
        <StudentTicketsView tickets={FIXTURE_LIST} />
      ) : (
        <StudentHelpCentreView />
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
      hasUnread: true,
      preview: "Thanks for reporting this. Which browser and device are you using?",
      previewAt: "2026-09-22T12:30:00.000Z",
    },
    {
      id: "11111111-1111-4111-8111-111111111102",
      reference: "EPS-T-E5F6G7H8",
      subject: "Question about shared Ghana catalogue",
      category: "content",
      status: "resolved",
      updatedAt: "2026-09-21T16:40:00.000Z",
      createdAt: "2026-09-21T16:40:00.000Z",
      hasUnread: true,
      preview: "We confirmed the catalogue is shared for all students on the Ghana syllabus.",
      previewAt: "2026-09-21T17:05:00.000Z",
    },
    {
      id: "11111111-1111-4111-8111-111111111103",
      reference: "EPS-T-I9J0K1L2",
      subject: "Weekly practice limit question",
      category: "billing",
      status: "open",
      updatedAt: "2026-09-20T09:00:00.000Z",
      createdAt: "2026-09-20T09:00:00.000Z",
      hasUnread: false,
      preview: "Can the weekly usage limit be increased for my plan?",
      previewAt: "2026-09-20T09:00:00.000Z",
    },
  ],
  total: 3,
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
  hasUnread: true,
  preview: "Could you also confirm whether the same file uploads after a refresh?",
  previewAt: "2026-09-23T11:00:00.000Z",
  description:
    "I selected a JPG under 5 MB in Settings, cropped it, and tapped Save photo. The dialog stayed on Saving and never finished.",
  firstUnreadAt: "2026-09-23T11:00:00.000Z",
  firstUnreadReplyId: "22222222-2222-4222-8222-222222222203",
  displayedPublicReplyIds: [
    "22222222-2222-4222-8222-222222222201",
    "22222222-2222-4222-8222-222222222203",
  ],
  messages: [
    {
      id: "description:11111111-1111-4111-8111-111111111101",
      body: "I selected a JPG under 5 MB in Settings, cropped it, and tapped Save photo. The dialog stayed on Saving and never finished.",
      createdAt: "2026-09-22T08:00:00.000Z",
      author: "you",
      kind: "description",
      isUnread: false,
    },
    {
      id: "22222222-2222-4222-8222-222222222201",
      body: "Thanks for reporting this. Which browser and device are you using, and does the same file upload after a refresh?",
      createdAt: "2026-09-22T12:30:00.000Z",
      author: "support",
      kind: "reply",
      isUnread: false,
    },
    {
      id: "22222222-2222-4222-8222-222222222202",
      body: "Chrome on Windows 11. I refreshed once and tried again with the same file.",
      createdAt: "2026-09-23T10:15:00.000Z",
      author: "you",
      kind: "reply",
      isUnread: false,
    },
    {
      id: "22222222-2222-4222-8222-222222222203",
      body: "Could you also confirm whether the same file uploads after a refresh?",
      createdAt: "2026-09-23T11:00:00.000Z",
      author: "support",
      kind: "reply",
      isUnread: true,
    },
  ],
};
