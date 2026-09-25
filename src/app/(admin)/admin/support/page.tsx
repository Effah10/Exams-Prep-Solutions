import type { Metadata } from "next";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";

import { TicketPriorityBadge, TicketStatusBadge } from "@/components/admin/ticket-badges";
import { EmptyState } from "@/components/feedback/empty-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { adminRoutes } from "@/lib/constants/routes";
import { listAdminTickets } from "@/lib/support/admin-ticket-queries";
import {
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
} from "@/lib/support/ticket-status";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("adminSupport") };
}

export default async function AdminSupportInboxPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    status?: string;
    category?: string;
    priority?: string;
    page?: string;
  }>;
}) {
  const params = await searchParams;
  const result = await listAdminTickets({
    q: params.q,
    status: params.status,
    category: params.category,
    priority: params.priority,
    page: params.page ? Number(params.page) : 1,
  });
  const t = await getTranslations("admin.support");
  const format = await getFormatter();
  const pageCount = Math.max(1, Math.ceil(result.total / result.pageSize));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">{t("title")}</h1>
        <p className="mt-1 text-sm text-muted">{t("description")}</p>
      </div>

      <Card className="p-3 sm:p-4">
        <form method="get" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.2fr)_repeat(3,minmax(0,9rem))_auto] lg:items-end">
          <Input
            name="q"
            placeholder={t("searchPlaceholder")}
            defaultValue={result.q}
            aria-label={t("searchPlaceholder")}
            className="h-10"
          />
          <Select name="status" defaultValue={result.status === "all" ? "" : result.status} className="h-10">
            <option value="">{t("allStatus")}</option>
            {TICKET_STATUSES.map((status) => (
              <option key={status} value={status}>
                {t(`status.${status}`)}
              </option>
            ))}
          </Select>
          <Select name="category" defaultValue={result.category === "all" ? "" : result.category} className="h-10">
            <option value="">{t("allCategories")}</option>
            {TICKET_CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {t(`category.${category}`)}
              </option>
            ))}
          </Select>
          <Select name="priority" defaultValue={result.priority === "all" ? "" : result.priority} className="h-10">
            <option value="">{t("allPriorities")}</option>
            {TICKET_PRIORITIES.map((priority) => (
              <option key={priority} value={priority}>
                {t(`priority.${priority}`)}
              </option>
            ))}
          </Select>
          <Button type="submit" variant="secondary" className="h-10">
            {t("apply")}
          </Button>
        </form>
      </Card>

      {result.error ? (
        <Card className="border-danger/30 bg-danger-soft">
          <p className="font-semibold text-danger">{t("listErrorTitle")}</p>
          <p className="mt-1 text-sm text-danger">{t("listErrorBody")}</p>
        </Card>
      ) : null}

      {!result.error && result.items.length === 0 ? (
        <EmptyState title={t("emptyTitle")} description={t("emptyBody")} />
      ) : null}

      {!result.error && result.items.length > 0 ? (
        <>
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
              {result.items.map((ticket) => (
                <li key={ticket.id} className="border-b border-border last:border-b-0">
                  <Link
                    href={`${adminRoutes.support}/tickets/${ticket.id}`}
                    className="block px-4 py-3 transition hover:bg-sea-blue-soft/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-sea-blue"
                  >
                    <div className="grid gap-2 lg:grid-cols-[9rem_minmax(0,1.4fr)_8rem_7rem_7rem_7rem_8rem] lg:items-start lg:gap-3">
                      <p className="font-mono text-xs font-semibold text-sea-blue">{ticket.reference}</p>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-foreground">{ticket.subject}</p>
                        <p className="mt-1 text-xs text-muted lg:hidden">
                          {ticket.studentName} · {t(`category.${ticket.category}`)}
                        </p>
                      </div>
                      <p className="hidden truncate text-sm text-foreground lg:block">{ticket.studentName}</p>
                      <p className="hidden text-sm text-muted lg:block">{t(`category.${ticket.category}`)}</p>
                      <div className="hidden lg:block">
                        <TicketPriorityBadge
                          priority={ticket.priority}
                          label={t(`priority.${ticket.priority}`)}
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <TicketStatusBadge status={ticket.status} label={t(`status.${ticket.status}`)} />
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

          <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted">
            <p>
              {t("pageInfo", {
                page: result.page,
                totalPages: pageCount,
                total: result.total,
              })}
            </p>
            <div className="flex gap-2">
              {result.page > 1 ? (
                <Button href={toQuery(params, result.page - 1)} variant="secondary">
                  {t("previousPage")}
                </Button>
              ) : null}
              {result.page < pageCount ? (
                <Button href={toQuery(params, result.page + 1)} variant="secondary">
                  {t("nextPage")}
                </Button>
              ) : null}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

function toQuery(
  params: {
    q?: string;
    status?: string;
    category?: string;
    priority?: string;
    page?: string;
  },
  page: number,
) {
  const search = new URLSearchParams();
  if (params.q?.trim()) search.set("q", params.q.trim());
  if (params.status) search.set("status", params.status);
  if (params.category) search.set("category", params.category);
  if (params.priority) search.set("priority", params.priority);
  if (page > 1) search.set("page", String(page));
  const qs = search.toString();
  return qs ? `${adminRoutes.support}?${qs}` : adminRoutes.support;
}
