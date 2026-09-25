import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { TicketConversationView } from "@/components/student/help/ticket-conversation-view";
import styles from "@/components/student/student-help.module.css";
import { studentRoutes } from "@/lib/constants/routes";
import { getStudentTicketDetail } from "@/lib/support/ticket-queries";

type PageProps = {
  params: Promise<{ id: string }>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const t = await getTranslations("meta");
  const { id } = await params;
  const result = await getStudentTicketDetail(id);
  if (result.status === "ok") {
    return { title: `${result.ticket.reference} · ${t("studentHelpTicket")}` };
  }
  return { title: t("studentHelpTicket") };
}

export default async function StudentHelpTicketPage({ params }: PageProps) {
  const t = await getTranslations("student.help");
  const { id } = await params;
  const result = await getStudentTicketDetail(id);

  if (result.status === "not_found") {
    notFound();
  }

  if (result.status === "error") {
    return (
      <div className={styles.page}>
        <div className={styles.errorState} role="alert">
          <p className={styles.errorTitle}>{t("listErrorTitle")}</p>
          <p className={styles.errorBody}>{t("listErrorBody")}</p>
          <Link href={studentRoutes.helpTickets} className={styles.secondaryButton}>
            {t("backToTickets")}
          </Link>
        </div>
      </div>
    );
  }

  return <TicketConversationView ticket={result.ticket} />;
}
