import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { TicketCreateForm } from "@/components/student/help/ticket-create-form";
import { requireStudent } from "@/lib/auth/require-student";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("studentHelpNew") };
}

export default async function StudentHelpNewTicketPage() {
  const { profile, user } = await requireStudent();

  return (
    <TicketCreateForm fullName={profile.fullName} email={user.email ?? ""} />
  );
}
