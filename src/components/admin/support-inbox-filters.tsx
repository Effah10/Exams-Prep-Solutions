"use client";

import { Search } from "lucide-react";
import { useTranslations } from "next-intl";

import { AdminSelectField, type AdminSelectOption } from "@/components/admin/content/admin-select";
import { TICKET_CATEGORIES, TICKET_PRIORITIES, TICKET_STATUSES, type TicketPriority } from "@/lib/support/ticket-status";
import c from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/support-inbox-filters.module.css";

const STATUS_TONES: Record<(typeof TICKET_STATUSES)[number], AdminSelectOption["tone"]> = {
  open: "blue",
  in_progress: "blue",
  waiting: "amber",
  resolved: "green",
  closed: "muted",
};

const PRIORITY_TONES: Record<TicketPriority, AdminSelectOption["tone"]> = {
  low: "muted",
  medium: "blue",
  high: "red",
};

/** GET form for the support inbox; filters live in the URL. */
export function SupportInboxFilters({
  q,
  status,
  category,
  priority,
}: {
  q: string;
  status: string;
  category: string;
  priority: string;
}) {
  const t = useTranslations("admin.support");

  return (
    <form method="get" role="search" aria-label={t("searchLabel")} className={styles.filters}>
      <div className={styles.search}>
        <label htmlFor="support-q" className={c.label}>
          {t("searchLabel")}
        </label>
        <div className={c.searchWrap}>
          <Search aria-hidden="true" size={16} className={c.searchIcon} />
          <input id="support-q" name="q" type="search" className={c.input} defaultValue={q} placeholder={t("searchPlaceholder")} maxLength={100} />
        </div>
      </div>
      <div>
        <label id="support-status-label" htmlFor="support-status" className={c.label}>
          {t("columns.status")}
        </label>
        <AdminSelectField
          id="support-status"
          labelId="support-status-label"
          name="status"
          defaultValue={status}
          options={[
            { value: "", label: t("allStatus") },
            ...TICKET_STATUSES.map((value) => ({ value, label: t(`status.${value}`), tone: STATUS_TONES[value] })),
          ]}
        />
      </div>
      <div>
        <label id="support-category-label" htmlFor="support-category" className={c.label}>
          {t("columns.category")}
        </label>
        <AdminSelectField
          id="support-category"
          labelId="support-category-label"
          name="category"
          defaultValue={category}
          options={[{ value: "", label: t("allCategories") }, ...TICKET_CATEGORIES.map((value) => ({ value, label: t(`category.${value}`) }))]}
        />
      </div>
      <div>
        <label id="support-priority-label" htmlFor="support-priority" className={c.label}>
          {t("columns.priority")}
        </label>
        <AdminSelectField
          id="support-priority"
          labelId="support-priority-label"
          name="priority"
          defaultValue={priority}
          options={[
            { value: "", label: t("allPriorities") },
            ...TICKET_PRIORITIES.map((value) => ({ value, label: t(`priority.${value}`), tone: PRIORITY_TONES[value] })),
          ]}
        />
      </div>
      <div className={styles.actions}>
        <button type="submit" className={c.buttonSecondary}>
          {t("apply")}
        </button>
      </div>
    </form>
  );
}
