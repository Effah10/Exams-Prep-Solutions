import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";

import {
  AdminTicketControls,
  AdminTicketReplyComposer,
} from "@/components/admin/admin-ticket-controls";
import { TicketPriorityBadge, TicketStatusBadge } from "@/components/admin/ticket-badges";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { adminRoutes } from "@/lib/constants/routes";
import { getAdminTicketDetail } from "@/lib/support/admin-ticket-queries";
import { cn } from "@/utils/cn";

type PageProps = {
  params: Promise<{ id: string }>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const t = await getTranslations("meta");
  const { id } = await params;
  const result = await getAdminTicketDetail(id);
  if (result.status === "ok") {
    return { title: `${result.ticket.reference} · ${t("adminSupportTicket")}` };
  }
  return { title: t("adminSupportTicket") };
}

export default async function AdminSupportTicketPage({ params }: PageProps) {
  const t = await getTranslations("admin.support");
  const format = await getFormatter();
  const { id } = await params;
  const result = await getAdminTicketDetail(id);

  if (result.status === "denied") {
    return (
      <Card>
        <p className="font-semibold text-foreground">{t("deniedTitle")}</p>
        <p className="mt-1 text-sm text-muted">{t("deniedBody")}</p>
      </Card>
    );
  }

  if (result.status === "not_found") {
    notFound();
  }

  if (result.status === "error") {
    return (
      <div className="space-y-4">
        <Card className="border-danger/30 bg-danger-soft">
          <p className="font-semibold text-danger">{t("detailErrorTitle")}</p>
          <p className="mt-1 text-sm text-danger">{t("detailErrorBody")}</p>
        </Card>
        <Button href={adminRoutes.support} variant="secondary">
          {t("backToInbox")}
        </Button>
      </div>
    );
  }

  const ticket = result.ticket;

  return (
    <div className="space-y-5">
      <div>
        <Link
          href={adminRoutes.support}
          className="inline-flex text-sm font-semibold text-sea-blue hover:underline"
        >
          ← {t("backToInbox")}
        </Link>
      </div>

      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs font-semibold text-sea-blue">{ticket.reference}</span>
          <TicketStatusBadge status={ticket.status} label={t(`status.${ticket.status}`)} />
          <TicketPriorityBadge
            priority={ticket.priority}
            label={t(`priority.${ticket.priority}`)}
          />
        </div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">{ticket.subject}</h1>
        <p className="text-sm text-muted">
          {ticket.student.fullName} · {t(`category.${ticket.category}`)} ·{" "}
          {t("updatedAt", {
            date: format.dateTime(new Date(ticket.updatedAt), {
              dateStyle: "medium",
              timeStyle: "short",
            }),
          })}
        </p>
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_17.5rem]">
        <div className="space-y-5">
          <Card className="space-y-3 overflow-hidden p-0">
            <div className="border-b border-border px-4 py-2.5">
              <h2 className="text-sm font-semibold text-foreground">{t("conversationTitle")}</h2>
            </div>
            <div className="space-y-2.5 px-4 pb-4">
              {ticket.messages.map((message) => (
                <article
                  key={message.id}
                  className={cn(
                    "rounded-xl border px-3 py-2.5",
                    message.isInternal
                      ? "border-amber-300/70 bg-amber-50"
                      : message.author === "staff"
                        ? "border-success/25 bg-success-soft/40"
                        : "border-border bg-background",
                  )}
                >
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-foreground">
                        {message.author === "student" ? t("authorStudent") : t("authorStaff")}
                      </span>
                      {message.isInternal ? (
                        <span className="rounded-full bg-amber-200/80 px-2 py-0.5 text-[0.65rem] font-bold uppercase tracking-wide text-amber-950">
                          {t("internalOnlyBanner")}
                        </span>
                      ) : null}
                      {message.kind === "description" ? (
                        <span className="text-[0.65rem] font-semibold uppercase tracking-wide text-muted">
                          {t("originalRequest")}
                        </span>
                      ) : null}
                    </div>
                    <time className="text-xs text-muted" dateTime={message.createdAt}>
                      {format.dateTime(new Date(message.createdAt), {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </time>
                  </div>
                  <p className="whitespace-pre-wrap text-sm leading-6 text-foreground">{message.body}</p>
                </article>
              ))}
            </div>
          </Card>

          <Card className="space-y-3">
            <h2 className="text-sm font-semibold text-foreground">{t("replyTitle")}</h2>
            <AdminTicketReplyComposer
              key={`${ticket.id}:${ticket.updatedAt}`}
              ticketId={ticket.id}
              expectedUpdatedAt={ticket.updatedAt}
              isClosed={ticket.status === "closed"}
            />
          </Card>
        </div>

        <aside className="space-y-4">
          <Card className="space-y-2.5">
            <h2 className="text-sm font-semibold text-foreground">{t("studentTitle")}</h2>
            <dl className="grid gap-2 text-sm">
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-muted">{t("studentName")}</dt>
                <dd className="text-foreground">{ticket.student.fullName}</dd>
              </div>
              {ticket.student.phone ? (
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-muted">{t("studentPhone")}</dt>
                  <dd className="text-foreground">{ticket.student.phone}</dd>
                </div>
              ) : null}
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-muted">{t("studentCountry")}</dt>
                <dd className="text-foreground">{ticket.student.countryCode}</dd>
              </div>
              {ticket.student.candidateType ? (
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-muted">{t("studentCandidate")}</dt>
                  <dd className="text-foreground">{ticket.student.candidateType}</dd>
                </div>
              ) : null}
              {ticket.student.schoolName ? (
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-muted">{t("studentSchool")}</dt>
                  <dd className="text-foreground">{ticket.student.schoolName}</dd>
                </div>
              ) : null}
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-muted">{t("studentActive")}</dt>
                <dd className="text-foreground">
                  {ticket.student.isActive ? t("studentActiveYes") : t("studentActiveNo")}
                </dd>
              </div>
            </dl>
          </Card>

          <Card className="space-y-2.5">
            <h2 className="text-sm font-semibold text-foreground">{t("controlsTitle")}</h2>
            <AdminTicketControls
              ticketId={ticket.id}
              status={ticket.status}
              priority={ticket.priority}
              expectedUpdatedAt={ticket.updatedAt}
            />
          </Card>
        </aside>
      </div>
    </div>
  );
}
