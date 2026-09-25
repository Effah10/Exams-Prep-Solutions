import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { StudentTicketsView } from "@/components/student/help/student-tickets-view";
import { listStudentTickets } from "@/lib/support/ticket-queries";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("studentHelpTickets") };
}

export default async function StudentHelpTicketsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; page?: string }>;
}) {
  const params = await searchParams;
  const page = Number.parseInt(params.page ?? "1", 10);
  const tickets = await listStudentTickets({
    status: params.status,
    page: Number.isFinite(page) ? page : 1,
  });

  return <StudentTicketsView tickets={tickets} />;
}
