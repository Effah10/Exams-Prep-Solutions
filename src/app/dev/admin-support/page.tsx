import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";

import {
  AdminTicketControls,
  AdminTicketReplyComposer,
} from "@/components/admin/admin-ticket-controls";
import { TicketPriorityBadge, TicketStatusBadge } from "@/components/admin/ticket-badges";
import { ADMIN_FIXTURE_NAMES, adminFixtureAccess, allowDevFixtures } from "@/app/dev/_fixtures/admin";
import { AdminShell } from "@/components/admin/admin-shell";
import { adminScopeLabel } from "@/lib/admin/labels";
import { adminNavGroups } from "@/lib/admin/navigation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import type { AdminTicketDetail, AdminTicketSummary } from "@/lib/support/admin-ticket-queries";
import {
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
} from "@/lib/support/ticket-status";
import { cn } from "@/utils/cn";

/**
 * Development-only admin support fixture (no auth / no DB writes).
 * Use for desktop/mobile layout screenshots. Live inbox remains /admin/support.
 */
export default async function AdminSupportDevPreview({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; theme?: string }>;
}) {
  if (!allowDevFixtures()) {
    notFound();
  }

  const params = await searchParams;
  const view = params.view === "ticket" ? "ticket" : "inbox";
  const t = await getTranslations("admin.support");
  const format = await getFormatter();

  const access = adminFixtureAccess("support");
  const tLevels = await getTranslations("admin.levels");

  return (
    <AdminShell
      fullName={ADMIN_FIXTURE_NAMES.support}
      levelLabel={tLevels(access.level)}
      scopeLabel={adminScopeLabel(access, tLevels("tabtech"))}
      theme={params.theme === "dark" ? "dark" : "light"}
      navGroups={adminNavGroups(access)}
    >
        <div className="w-full">
          {view === "ticket" ? (
            <TicketFixture />
          ) : (
            <div className="space-y-4">
              <div>
                <h1 className="text-xl font-semibold tracking-tight text-foreground">{t("title")}</h1>
                <p className="mt-1 text-sm text-muted">{t("description")}</p>
              </div>

              <Card className="p-3 sm:p-4">
                <form className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.2fr)_repeat(3,minmax(0,9rem))_auto] lg:items-end">
                  <Input
                    name="q"
                    placeholder={t("searchPlaceholder")}
                    defaultValue=""
                    aria-label={t("searchPlaceholder")}
                    className="h-10"
                  />
                  <Select name="status" defaultValue="" className="h-10">
                    <option value="">{t("allStatus")}</option>
                    {TICKET_STATUSES.map((status) => (
                      <option key={status} value={status}>
                        {t(`status.${status}`)}
                      </option>
                    ))}
                  </Select>
                  <Select name="category" defaultValue="" className="h-10">
                    <option value="">{t("allCategories")}</option>
                    {TICKET_CATEGORIES.map((category) => (
                      <option key={category} value={category}>
                        {t(`category.${category}`)}
                      </option>
                    ))}
                  </Select>
                  <Select name="priority" defaultValue="" className="h-10">
                    <option value="">{t("allPriorities")}</option>
                    {TICKET_PRIORITIES.map((priority) => (
                      <option key={priority} value={priority}>
                        {t(`priority.${priority}`)}
                      </option>
                    ))}
                  </Select>
                  <Button type="button" variant="secondary" className="h-10">
                    {t("apply")}
                  </Button>
                </form>
              </Card>

              <Card className="overflow-hidden p-0">
                <div className="hidden border-b border-border bg-background/70 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-muted lg:grid lg:grid-cols-[9rem_minmax(0,1.4fr)_8rem_7rem_7rem_7rem_8rem] lg:gap-3">
                  <span>{t("columns.reference")}</span>
                  <span>{t("columns.subject")}</span>
                  <span>{t("columns.student")}</span>
                  <span>{t("columns.category")}</span>
                  <span>{t("columns.priority")}</span>
                  <span>{t("columns.status")}</span>
                  <span>{t("columns.updated")}</span>
                </div>
                <ul>
                  {FIXTURE_LIST.map((ticket) => (
                    <li key={ticket.id} className="border-b border-border last:border-b-0">
                      <Link
                        href="/dev/admin-support?view=ticket"
                        className="block px-4 py-3 transition hover:bg-sea-blue-soft/40"
                      >
                        <div className="grid gap-2 lg:grid-cols-[9rem_minmax(0,1.4fr)_8rem_7rem_7rem_7rem_8rem] lg:items-start lg:gap-3">
                          <p className="font-mono text-xs font-semibold text-sea-blue">
                            {ticket.reference}
                          </p>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-foreground">
                              {ticket.subject}
                            </p>
                            <p className="mt-1 text-xs text-muted lg:hidden">
                              {ticket.studentName} · {t(`category.${ticket.category}`)}
                            </p>
                          </div>
                          <p className="hidden truncate text-sm text-foreground lg:block">
                            {ticket.studentName}
                          </p>
                          <p className="hidden text-sm text-muted lg:block">
                            {t(`category.${ticket.category}`)}
                          </p>
                          <div className="hidden lg:block">
                            <TicketPriorityBadge
                              priority={ticket.priority}
                              label={t(`priority.${ticket.priority}`)}
                            />
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <TicketStatusBadge
                              status={ticket.status}
                              label={t(`status.${ticket.status}`)}
                            />
                            <span className="lg:hidden">
                              <TicketPriorityBadge
                                priority={ticket.priority}
                                label={t(`priority.${ticket.priority}`)}
                              />
                            </span>
                          </div>
                          <p className="text-xs text-muted">
                            {format.dateTime(new Date(ticket.updatedAt), {
                              dateStyle: "medium",
                              timeStyle: "short",
                            })}
                          </p>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              </Card>
              <p className="text-xs text-muted">
                Fixture only — sample conversation data. Do not use for live ticket replies.
              </p>
            </div>
          )}
        </div>
    </AdminShell>
  );
}

async function TicketFixture() {
  const t = await getTranslations("admin.support");
  const format = await getFormatter();
  const ticket = FIXTURE_TICKET;

  return (
    <div className="space-y-5">
      <div>
        <Link
          href="/dev/admin-support"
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
                  <p className="whitespace-pre-wrap text-sm leading-6 text-foreground">
                    {message.body}
                  </p>
                </article>
              ))}
            </div>
          </Card>

          <Card className="space-y-3">
            <h2 className="text-sm font-semibold text-foreground">{t("replyTitle")}</h2>
            <AdminTicketReplyComposer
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
                <dt className="text-xs font-semibold uppercase tracking-wide text-muted">
                  {t("studentName")}
                </dt>
                <dd className="text-foreground">{ticket.student.fullName}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-muted">
                  {t("studentPhone")}
                </dt>
                <dd className="text-foreground">{ticket.student.phone}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-muted">
                  {t("studentCountry")}
                </dt>
                <dd className="text-foreground">{ticket.student.countryCode}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-muted">
                  {t("studentCandidate")}
                </dt>
                <dd className="text-foreground">{ticket.student.candidateType}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-muted">
                  {t("studentSchool")}
                </dt>
                <dd className="text-foreground">{ticket.student.schoolName}</dd>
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

      <p className="text-xs text-muted">
        Fixture only — sample conversation data. Do not use for live ticket replies.
      </p>
    </div>
  );
}

const FIXTURE_LIST: AdminTicketSummary[] = [
  {
    id: "11111111-1111-4111-8111-111111111101",
    reference: "EPS-T-A1B2C3D4",
    subject: "Profile photo will not save",
    category: "technical",
    priority: "high",
    status: "waiting",
    updatedAt: "2026-09-23T10:15:00.000Z",
    createdAt: "2026-09-22T08:00:00.000Z",
    studentId: "a1111111-1111-4111-8111-111111111111",
    studentName: "Kwame Effah Adu",
  },
  {
    id: "11111111-1111-4111-8111-111111111102",
    reference: "EPS-T-E5F6G7H8",
    subject: "Question about shared Ghana catalogue",
    category: "content",
    priority: "medium",
    status: "open",
    updatedAt: "2026-09-21T16:40:00.000Z",
    createdAt: "2026-09-21T16:40:00.000Z",
    studentId: "a1111111-1111-4111-8111-111111111111",
    studentName: "Kwame Effah Adu",
  },
];

const FIXTURE_TICKET: AdminTicketDetail = {
  ...FIXTURE_LIST[0],
  description:
    "I tried to upload a new profile photo on Settings. The crop dialog opens, but Save does nothing and the old photo stays.",
  student: {
    id: "a1111111-1111-4111-8111-111111111111",
    fullName: "Kwame Effah Adu",
    phone: "+233241111111",
    countryCode: "GH",
    candidateType: "school",
    schoolName: "Alpha SHS",
    isActive: true,
  },
  messages: [
    {
      id: "description:11111111-1111-4111-8111-111111111101",
      body: "I tried to upload a new profile photo on Settings. The crop dialog opens, but Save does nothing and the old photo stays.",
      createdAt: "2026-09-22T08:00:00.000Z",
      author: "student",
      kind: "description",
      isInternal: false,
    },
    {
      id: "22222222-2222-4222-8222-222222222201",
      body: "Thanks for reporting this. We are checking avatar storage grants for your account.",
      createdAt: "2026-09-22T11:20:00.000Z",
      author: "staff",
      kind: "reply",
      isInternal: false,
    },
    {
      id: "22222222-2222-4222-8222-222222222202",
      body: "Internal: confirm migration 013 Storage policies before asking the student to retry.",
      createdAt: "2026-09-22T11:22:00.000Z",
      author: "staff",
      kind: "internal",
      isInternal: true,
    },
    {
      id: "22222222-2222-4222-8222-222222222203",
      body: "I tried again just now and it still fails after crop.",
      createdAt: "2026-09-23T10:15:00.000Z",
      author: "student",
      kind: "reply",
      isInternal: false,
    },
  ],
};
