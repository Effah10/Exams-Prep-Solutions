"use client";

import { ChevronLeft, ChevronRight, Loader2, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useMemo, useState, useTransition } from "react";

import { AdminSelectField, type AdminSelectOption } from "@/components/admin/content/admin-select";
import { markSubmissionsWithAiAction } from "@/lib/admin/theory-submission-actions";
import {
  SUBMISSION_STATUSES,
  submissionQuery,
  submissionReason,
  type SubmissionFilters,
  type SubmissionItem,
  type SubmissionQueue,
  type SubmissionStatus,
} from "@/lib/admin/theory-submissions";
import { cn } from "@/utils/cn";
import team from "@/components/admin/admin-team.module.css";
import directory from "@/components/admin/students/admin-students.module.css";
import styles from "@/components/admin/theory-marking/theory-marking.module.css";

const REFRESH_MS = 5000;
const TONE: Record<SubmissionStatus, AdminSelectOption["tone"]> = { processing: "blue", needs_attention: "amber", failed: "amber", marked: "green" };

export function TheorySubmissionQueue({ queue, filters, basePath }: { queue: SubmissionQueue | null; filters: SubmissionFilters; basePath: string }) {
  const t = useTranslations("admin.theoryMarking");
  const f = useFormatter();
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>([]);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [pending, startTransition] = useTransition();
  const markable = useMemo(() => (queue?.items ?? []).filter((item) => item.state.canMark).map((item) => item.attemptId), [queue]);
  const chosen = selected.filter((id) => markable.includes(id));
  const processing = (queue?.counts.processing ?? 0) > 0;

  // Keeps statuses current while answers are being marked; stops when nothing is in progress.
  useEffect(() => {
    if (!processing) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [processing, router]);

  const mark = (ids: string[]) => startTransition(async () => {
    const result = await markSubmissionsWithAiAction(ids);
    setNotice(!result.ok
      ? { text: t(`actionError.${result.error}`), error: true }
      : result.started === 0
        ? { text: t(`actionError.${result.error ?? "failed"}`), error: true }
        : { text: t("bulk.started", { started: result.started, skipped: result.skipped }), error: false });
    setSelected([]);
    router.refresh();
  });

  const paperName = (title: string | null, year: number | null) => [title, year].filter(Boolean).join(" · ") || t("untitledPaper");
  const when = (value: string | null) => (value ? f.dateTime(new Date(value), { dateStyle: "medium", timeStyle: "short" }) : "—");
  const href = (item: SubmissionItem) => `${basePath}/${item.attemptId}`;
  const toggle = (id: string) => setSelected((current) => (current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]));
  const filtered = Boolean(filters.subject || filters.paper || filters.status);
  const papers = (queue?.papers ?? []).filter((paper) => !filters.subject || paper.subjectId === filters.subject);
  const pageHref = (page: number) => `${basePath}${submissionQuery(filters, page)}`;

  const status = (item: SubmissionItem) => {
    const reason = submissionReason(item.state.reason);
    return (
      <div className={styles.statusCell}>
        <span className={cn(team.badge, styles.statusBadge)} data-status={item.state.status}>{t(`status.${item.state.status}`)}</span>
        {item.state.status === "marked" && item.awarded !== null && item.maximum !== null ? (
          <span className={styles.subtle}>{t("resultShort", { awarded: f.number(item.awarded), maximum: f.number(item.maximum), percentage: f.number(item.percentage ?? 0) })}</span>
        ) : item.state.status === "processing" ? (
          <span className={styles.subtle}>{t("progressShort", { completed: item.state.completed, total: item.state.total })}</span>
        ) : reason ? <span className={styles.subtle}>{t(`reason.${reason}`)}</span> : null}
        {item.state.flagged ? <span className={styles.flag}>{t("flagged")}</span> : null}
      </div>
    );
  };
  const checkbox = (item: SubmissionItem) => item.state.canMark ? (
    <input type="checkbox" checked={selected.includes(item.attemptId)} onChange={() => toggle(item.attemptId)} aria-label={t("bulk.selectOne", { name: item.studentName })} />
  ) : null;
  const rowAction = (item: SubmissionItem) => item.state.canMark ? (
    <button type="button" className={styles.rowButton} disabled={pending} onClick={() => mark([item.attemptId])}>
      {t(item.state.status === "failed" ? "action.retry" : "action.mark")}
    </button>
  ) : null;

  return (
    <>
      {queue?.paused || queue?.dailyCapReached ? (
        <p className={cn(team.status, team.statusError)} role="alert" data-testid="theory-marking-paused">
          {t(queue.paused ? "paused" : "dailyCap")}
        </p>
      ) : null}
      {queue ? (
        <ul className={cn(styles.counts, styles.countsFour)} aria-label={t("countsLabel")}>
          {SUBMISSION_STATUSES.map((value) => (
            <li key={value}>
              <Link
                href={`${basePath}${submissionQuery({ ...filters, status: filters.status === value ? "" : value })}`}
                className={styles.countCard}
                data-status={value}
                aria-current={filters.status === value ? "true" : undefined}
              >
                <span className={styles.countValue}>{f.number(queue.counts[value])}</span>
                <span className={styles.countLabel}>{t(`status.${value}`)}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}

      <form method="get" action={basePath} className={cn(team.card, styles.toolbar)} aria-label={t("filters.label")}>
        <div>
          <label id="marking-subject-label" className={team.filterLabel} htmlFor="marking-subject">{t("subject")}</label>
          <AdminSelectField id="marking-subject" labelId="marking-subject-label" name="subject" defaultValue={filters.subject}
            options={[{ value: "", label: t("filters.allSubjects") }, ...(queue?.subjects ?? []).map((item) => ({ value: item.id, label: item.name }))]} />
        </div>
        <div>
          <label id="marking-paper-label" className={team.filterLabel} htmlFor="marking-paper">{t("paper")}</label>
          <AdminSelectField id="marking-paper" labelId="marking-paper-label" name="paper" defaultValue={filters.paper}
            options={[{ value: "", label: t("filters.allPapers") }, ...papers.map((item) => ({ value: item.id, label: paperName(item.title, item.year) }))]} />
        </div>
        <div>
          <label id="marking-status-label" className={team.filterLabel} htmlFor="marking-status">{t("statusLabel")}</label>
          <AdminSelectField id="marking-status" labelId="marking-status-label" name="status" defaultValue={filters.status}
            options={[{ value: "", label: t("filters.allStatuses") }, ...SUBMISSION_STATUSES.map((value) => ({ value, label: t(`status.${value}`), tone: TONE[value] }))]} />
        </div>
        <div className={directory.toolbarActions}>
          <button className={team.primary} type="submit">{t("filters.apply")}</button>
          {filtered ? <Link className={team.ghost} href={basePath}>{t("filters.clear")}</Link> : null}
        </div>
      </form>

      {notice ? <p className={cn(team.status, notice.error ? team.statusError : team.statusOk)} role="status">{notice.text}</p> : null}
      {!queue ? (
        <p className={cn(team.status, team.statusError)} role="alert">{t("loadError")}</p>
      ) : queue.items.length === 0 ? (
        <section className={team.card}><p className={team.empty}>{filtered ? t("empty") : t("emptyAll")}</p></section>
      ) : (
        <>
          <div className={styles.bulkBar}>
            <p className={directory.resultMeta} aria-live="polite">{t("results", { count: queue.total })}</p>
            {markable.length > 0 ? (
              <>
                <button type="button" className={team.ghost} onClick={() => setSelected(chosen.length === markable.length ? [] : markable)}>
                  {t(chosen.length === markable.length ? "bulk.clear" : "bulk.selectAll")}
                </button>
                <button type="button" className={team.primary} disabled={!chosen.length || pending} onClick={() => mark(chosen)} data-testid="bulk-mark-ai">
                  {pending ? <Loader2 size={16} className={styles.spin} aria-hidden="true" /> : <Sparkles size={16} aria-hidden="true" />}
                  {t("bulk.mark", { count: chosen.length })}
                </button>
              </>
            ) : null}
          </div>
          <section className={cn(team.card, team.desktopOnly, directory.tableWrap)}>
            <table className={team.table}>
              <thead>
                <tr>
                  <th className={styles.checkCol}><span className="sr-only">{t("bulk.select")}</span></th>
                  <th>{t("student")}</th><th>{t("paper")}</th><th>{t("submitted")}</th><th>{t("statusLabel")}</th>
                  <th><span className="sr-only">{t("actions")}</span></th>
                </tr>
              </thead>
              <tbody>
                {queue.items.map((item) => (
                  <tr key={item.attemptId}>
                    <td className={styles.checkCol}>{checkbox(item)}</td>
                    <td><Link className={directory.nameLink} href={href(item)}>{item.studentName}</Link></td>
                    <td className={styles.paperCell}>
                      {paperName(item.paperTitle ?? item.subjectName, item.paperYear)}
                      <span className={styles.subtle}>{[item.paperTitle ? item.subjectName : null, t(item.fullExam ? "kind.full" : "kind.theory")].filter(Boolean).join(" · ")}</span>
                    </td>
                    <td className={directory.cellMuted}><time dateTime={item.submittedAt ?? undefined}>{when(item.submittedAt)}</time></td>
                    <td>{status(item)}</td>
                    <td>
                      <div className={styles.rowActions}>
                        {rowAction(item)}
                        <Link className={styles.rowAction} href={href(item)} aria-label={t("openFor", { name: item.studentName })}>
                          {t("action.review")}<ChevronRight aria-hidden="true" size={14} />
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section className={cn(team.card, team.mobileOnly)}>
            <ul className={directory.mobileCards}>
              {queue.items.map((item) => (
                <li key={item.attemptId} className={styles.mobileItem}>
                  <div className={styles.mobileHead}>
                    <div className={styles.mobileName}>{checkbox(item)}<Link className={directory.nameLink} href={href(item)}>{item.studentName}</Link></div>
                  </div>
                  <p className={styles.subtle}>{paperName(item.paperTitle ?? item.subjectName, item.paperYear)} · {when(item.submittedAt)}</p>
                  {status(item)}
                  <div className={styles.rowActions}>{rowAction(item)}<Link className={styles.rowAction} href={href(item)} aria-label={t("openFor", { name: item.studentName })}>{t("action.review")}<ChevronRight aria-hidden="true" size={14} /></Link></div>
                </li>
              ))}
            </ul>
          </section>
          {queue.pageCount > 1 ? (
            <nav className={directory.pager} aria-label={t("pagination.label")}>
              {queue.page > 1 ? <Link className={team.secondary} href={pageHref(queue.page - 1)} rel="prev"><ChevronLeft aria-hidden="true" size={16} />{t("pagination.previous")}</Link> : null}
              <span className={directory.resultMeta}>{t("pagination.status", { page: queue.page, count: queue.pageCount })}</span>
              {queue.page < queue.pageCount ? <Link className={team.secondary} href={pageHref(queue.page + 1)} rel="next">{t("pagination.next")}<ChevronRight aria-hidden="true" size={16} /></Link> : null}
            </nav>
          ) : null}
        </>
      )}
    </>
  );
}
