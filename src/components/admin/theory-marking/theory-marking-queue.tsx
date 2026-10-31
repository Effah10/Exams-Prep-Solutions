"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useMemo, useState } from "react";

import { authoriseTheoryAutoRedispatch, type TheoryAutoException } from "@/lib/admin/theory-auto-actions";
import {
  enqueueTheoryAutoBulkAttemptsAction,
  previewTheoryAutoBulkAttemptsAction,
} from "@/lib/admin/theory-auto-guide-actions";
import type { TheoryAutoProcessingStatus } from "@/lib/admin/theory-auto-processing";
import {
  summariseTheoryAutoBulkPreview,
  summariseTheoryAutoBulkResults,
  theoryQuestionListPreview,
  type TheoryAutoBulkPreviewSummary,
  type TheoryAutoBulkReasonGroup,
} from "@/lib/admin/theory-auto-preview";
import { TheoryAutoProcessingBanner } from "@/components/admin/theory-marking/theory-auto-processing-banner";
import { TheoryAutoBulkDialog } from "@/components/admin/theory-marking/theory-auto-bulk-dialog";

import { AdminSelectField, type AdminSelectOption } from "@/components/admin/content/admin-select";
import { studentPageWindow } from "@/lib/admin/student-directory";
import { theoryMarkingQuery, type TheoryMarkingFilters, type TheoryMarkingStatus, type TheoryQueue, type TheoryQueueItem } from "@/lib/admin/theory-marking";
import { theoryAutoSetupQuery } from "@/lib/admin/theory-auto-setup";
import { adminRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";
import team from "@/components/admin/admin-team.module.css";
import directory from "@/components/admin/students/admin-students.module.css";
import styles from "@/components/admin/theory-marking/theory-marking.module.css";

const STATUS_TONE: Record<TheoryMarkingStatus, AdminSelectOption["tone"]> = { awaiting: "amber", in_progress: "blue", marked: "green" };

export function TheoryMarkingQueue({
  queue,
  filters,
  basePath,
  exceptions = [],
  tabs = null,
  processing = null,
}: {
  queue: TheoryQueue | null;
  filters: TheoryMarkingFilters;
  basePath: string;
  exceptions?: TheoryAutoException[];
  tabs?: React.ReactNode;
  processing?: TheoryAutoProcessingStatus | null;
}) {
  const t = useTranslations("admin.theoryMarking");
  const f = useFormatter();
  const router = useRouter();
  const [pendingJob, setPendingJob] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkPending, setBulkPending] = useState(false);
  const [bulkNotice, setBulkNotice] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [dialogMode, setDialogMode] = useState<"confirm" | "outcome">("confirm");
  const [preview, setPreview] = useState<TheoryAutoBulkPreviewSummary | null>(null);
  const [outcomeGroups, setOutcomeGroups] = useState<TheoryAutoBulkReasonGroup[] | null>(null);
  const eligible = useMemo(
    () => (queue?.items ?? []).filter((item) => item.markingStatus === "awaiting" || item.markingStatus === "in_progress"),
    [queue?.items],
  );
  const setupRequired = exceptions.some((item) => item.reason === "missing_or_unapproved_guide");
  const setupHref = `${basePath}${theoryAutoSetupQuery({ subject: filters.subject, paper: filters.paper, page: 1, question: "" })}`;

  const toggle = (attemptId: string) => {
    setSelected((current) => (current.includes(attemptId) ? current.filter((id) => id !== attemptId) : [...current, attemptId]));
    setBulkNotice(null);
  };
  const toggleAllEligible = () => {
    const ids = eligible.map((item) => item.attemptId);
    setSelected((current) => (current.length === ids.length ? [] : ids));
    setBulkNotice(null);
  };

  const openConfirm = async () => {
    if (!selected.length || bulkPending) return;
    setBulkPending(true);
    const result = await previewTheoryAutoBulkAttemptsAction(selected);
    setBulkPending(false);
    if (!result.ok) {
      setBulkNotice(t("bulkMark.failed"));
      return;
    }
    const summary = summariseTheoryAutoBulkPreview(result.rows, selected.length);
    setPreview(summary);
    setOutcomeGroups(null);
    setDialogMode("confirm");
    setConfirmOpen(true);
  };

  const confirmQueue = async () => {
    if (!selected.length || bulkPending) return;
    setBulkPending(true);
    const result = await enqueueTheoryAutoBulkAttemptsAction(selected);
    setBulkPending(false);
    if (!result.ok) {
      setConfirmOpen(false);
      setBulkNotice(t("bulkMark.failed"));
      return;
    }
    const summary = summariseTheoryAutoBulkResults(result.results);
    setOutcomeGroups(summary.groups);
    setPreview((current) => current
      ? { ...current, eligible: summary.queued, alreadyActive: summary.alreadyActive, groups: summary.groups, answers: result.results.length }
      : {
          submissions: selected.length,
          answers: result.results.length,
          eligible: summary.queued,
          alreadyActive: summary.alreadyActive,
          groups: summary.groups,
        });
    setDialogMode("outcome");
    setBulkNotice(
      processing && !processing.processingEnabled
        ? t("bulkMark.donePaused", { queued: summary.queued, skipped: summary.skipped })
        : t("bulkMark.done", { queued: summary.queued, skipped: summary.skipped }),
    );
    setSelected([]);
    router.refresh();
  };

  const reasonLabel = (reason: string | null) => {
    switch (reason) {
      case "missing_or_unapproved_guide":
        return t("exceptions.reason.missing_or_unapproved_guide");
      case "allocation_mismatch":
        return t("exceptions.reason.allocation_mismatch");
      case "unsupported_answer":
        return t("exceptions.reason.unsupported_answer");
      case "invalid_output":
        return t("exceptions.reason.invalid_output");
      case "possible_instructions":
        return t("exceptions.reason.possible_instructions");
      case "provider_timeout":
        return t("exceptions.reason.provider_timeout");
      case "provider_failure":
        return t("exceptions.reason.provider_failure");
      case "lease_expired_after_dispatch":
        return t("exceptions.reason.lease_expired_after_dispatch");
      case "question_changed":
        return t("exceptions.reason.question_changed");
      case "manual_intervention":
        return t("exceptions.reason.manual_intervention");
      case "ambiguous_mark":
        return t("exceptions.reason.ambiguous_mark");
      case "missing_reference_answer":
        return t("exceptions.reason.missing_reference_answer");
      default:
        return t("exceptions.reason.other");
    }
  };

  const exceptionAction = (item: TheoryAutoException) => {
    if (item.reason === "missing_or_unapproved_guide" && item.questionId) {
      return {
        href: `${adminRoutes.theoryMarking}${theoryAutoSetupQuery({ subject: "", paper: "", page: 1, question: item.questionId })}`,
        label: t("exceptions.setUpQuestion"),
      };
    }
    if (item.status === "unknown" || item.status === "confirmed_failure" || item.status === "needs_review") {
      return null;
    }
    return {
      href: `${basePath}/${item.attemptId}`,
      label: item.reason === "manual_intervention" ? t("exceptions.reviewAnswer") : t("exceptions.open"),
    };
  };

  const filtered = Boolean(filters.subject || filters.paper || filters.status);
  const subjects = queue?.subjects ?? [];
  const papers = (queue?.papers ?? []).filter((paper) => !filters.subject || paper.subjectId === filters.subject);
  const paperName = (title: string | null, year: number | null) => [title, year].filter(Boolean).join(" · ") || t("untitledPaper");

  const subjectOptions: AdminSelectOption[] = [{ value: "", label: t("filters.allSubjects") }, ...subjects.map((item) => ({ value: item.id, label: item.name }))];
  const paperOptions: AdminSelectOption[] = [{ value: "", label: t("filters.allPapers") }, ...papers.map((item) => ({ value: item.id, label: paperName(item.title, item.year) }))];
  const statusOptions: AdminSelectOption[] = [
    { value: "", label: t("filters.allStatuses") },
    ...(["awaiting", "in_progress", "marked"] as const).map((value) => ({ value, label: t(`status.${value}`), tone: STATUS_TONE[value] })),
  ];
  const pageHref = (page: number) => `${basePath}${theoryMarkingQuery(filters, page)}`;
  const href = (item: TheoryQueueItem) => `${basePath}/${item.attemptId}`;
  const when = (value: string | null) => (value ? f.dateTime(new Date(value), { dateStyle: "medium", timeStyle: "short" }) : "—");

  const badge = (item: TheoryQueueItem) => (
    <span className={cn(team.badge, styles.statusBadge)} data-status={item.markingStatus}>
      {t(`status.${item.markingStatus}`)}
    </span>
  );
  const result = (item: TheoryQueueItem) =>
    item.markingStatus === "marked" && item.awardedTotal !== null && item.maximumTotal !== null
      ? t("resultShort", { awarded: f.number(item.awardedTotal), maximum: f.number(item.maximumTotal), percentage: f.number(item.percentage ?? 0) })
      : null;

  return (
    <div className={team.page}>
      <header className={team.head}>
        <div>
          <h1 className={team.title}>{t("title")}</h1>
          <p className={team.subtitle}>{t("subtitle")}</p>
        </div>
      </header>

      {tabs}
      {processing ? (
        <TheoryAutoProcessingBanner
          status={processing}
          setupRequired={setupRequired}
          setupHref={setupRequired ? setupHref : null}
          missingCount={exceptions.filter((item) => item.reason === "missing_or_unapproved_guide").length}
        />
      ) : null}

      {exceptions.length > 0 ? (
        <section className={cn(team.card, styles.exceptionsPanel)} aria-label={t("exceptions.title")}>
          <div className={styles.exceptionsHead}>
            <h2 className={styles.setupTitle}>{t("exceptions.title")}</h2>
            <p className={styles.subtle}>{t("exceptions.body")}</p>
          </div>
          <ul className={styles.exceptionList}>
            {exceptions.map((item) => {
              const action = exceptionAction(item);
              const preview = theoryQuestionListPreview({ questionText: item.questionPreview ?? "" });
              return (
                <li key={item.jobId} className={styles.exceptionCard}>
                  <div className={styles.exceptionMain}>
                    <p className={styles.cellStrong}>{item.studentName ?? t("exceptions.unknownStudent")}</p>
                    <p className={styles.subtle}>{paperName(item.paperTitle, item.paperYear)}</p>
                    {preview && preview !== "—" ? <p className={styles.exceptionQuestion}>{preview}</p> : null}
                    <span className={styles.exceptionReason} data-reason={item.reason ?? "other"}>{reasonLabel(item.reason)}</span>
                  </div>
                  <div className={styles.exceptionActions}>
                    {action ? <Link className={styles.rowAction} href={action.href}>{action.label}</Link> : null}
                    {!action || action.label !== t("exceptions.open") ? (
                      <Link className={styles.rowAction} href={`${basePath}/${item.attemptId}`}>{t("exceptions.open")}</Link>
                    ) : null}
                    {item.status === "unknown"
                      || item.status === "confirmed_failure"
                      || (item.status === "needs_review" && item.reason !== "manual_intervention") ? (
                      <button
                        type="button"
                        className={team.secondary}
                        disabled={pendingJob === item.jobId}
                        onClick={async () => {
                          setPendingJob(item.jobId);
                          await authoriseTheoryAutoRedispatch(item.jobId);
                          setPendingJob(null);
                          router.refresh();
                        }}
                      >
                        {t("exceptions.allowAgain")}
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {queue ? (
        <ul className={styles.counts} aria-label={t("countsLabel")}>
          {(["awaiting", "in_progress", "marked"] as const).map((status) => (
            <li key={status}>
              <Link
                href={`${basePath}${theoryMarkingQuery({ ...filters, status: filters.status === status ? "" : status }, 1)}`}
                className={styles.countCard}
                data-status={status}
                aria-current={filters.status === status ? "true" : undefined}
              >
                <span className={styles.countValue}>{f.number(queue.counts[status])}</span>
                <span className={styles.countLabel}>{t(`status.${status}`)}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}

      <form method="get" action={basePath} className={cn(team.card, styles.toolbar)} aria-label={t("filters.label")}>
        <div>
          <label id="marking-subject-label" className={team.filterLabel} htmlFor="marking-subject">{t("subject")}</label>
          <AdminSelectField id="marking-subject" labelId="marking-subject-label" name="subject" defaultValue={filters.subject} options={subjectOptions} />
        </div>
        <div>
          <label id="marking-paper-label" className={team.filterLabel} htmlFor="marking-paper">{t("paper")}</label>
          <AdminSelectField id="marking-paper" labelId="marking-paper-label" name="paper" defaultValue={filters.paper} options={paperOptions} />
        </div>
        <div>
          <label id="marking-status-label" className={team.filterLabel} htmlFor="marking-status">{t("statusLabel")}</label>
          <AdminSelectField id="marking-status" labelId="marking-status-label" name="status" defaultValue={filters.status} options={statusOptions} />
        </div>
        <div className={directory.toolbarActions}>
          <button className={team.primary} type="submit">{t("filters.apply")}</button>
          {filtered ? <Link className={team.ghost} href={basePath}>{t("filters.clear")}</Link> : null}
        </div>
      </form>

      {!queue ? (
        <p className={cn(team.status, team.statusError)} role="alert">{t("loadError")}</p>
      ) : queue.items.length === 0 ? (
        <section className={team.card}>
          <p className={team.empty}>{filtered ? t("empty") : t("emptyAll")}</p>
        </section>
      ) : (
        <>
          <p className={directory.resultMeta} aria-live="polite">{t("results", { count: queue.total })}</p>
          {eligible.length > 0 ? (
            <div className={styles.bulkBar}>
              <button type="button" className={team.ghost} onClick={toggleAllEligible}>
                {selected.length === eligible.length ? t("bulkMark.clear") : t("bulkMark.selectAll")}
              </button>
              <button type="button" className={team.primary} disabled={!selected.length || bulkPending} onClick={() => void openConfirm()}>
                {bulkPending ? t("bulkMark.working") : t("bulkMark.action", { count: selected.length })}
              </button>
              {bulkNotice ? <p className={cn(styles.bulkFeedback, styles.note)} role="status">{bulkNotice}</p> : null}
            </div>
          ) : null}
          <section className={cn(team.card, team.desktopOnly, directory.tableWrap)}>
            <table className={team.table}>
              <thead>
                <tr>
                  <th className={styles.checkCol}><span className="sr-only">{t("bulkMark.select")}</span></th>
                  <th>{t("student")}</th>
                  <th>{t("subject")}</th>
                  <th>{t("paper")}</th>
                  <th>{t("submitted")}</th>
                  <th>{t("answers")}</th>
                  <th>{t("statusLabel")}</th>
                </tr>
              </thead>
              <tbody>
                {queue.items.map((item) => (
                  <tr key={item.attemptId}>
                    <td className={styles.checkCol}>
                      {item.markingStatus === "awaiting" || item.markingStatus === "in_progress" ? (
                        <input
                          type="checkbox"
                          checked={selected.includes(item.attemptId)}
                          onChange={() => toggle(item.attemptId)}
                          aria-label={t("bulkMark.selectOne", { name: item.studentName })}
                        />
                      ) : null}
                    </td>
                    <td>
                      <Link className={directory.nameLink} href={href(item)}>{item.studentName}</Link>
                    </td>
                    <td className={directory.cellMuted}>{item.subjectName}</td>
                    <td className={styles.paperCell}>{paperName(item.paperTitle, item.paperYear)}</td>
                    <td className={directory.cellMuted}>
                      <time dateTime={item.submittedAt ?? undefined}>{when(item.submittedAt)}</time>
                      {item.autoSubmitted ? <span className={styles.subtle}>{t("autoSubmitted")}</span> : null}
                    </td>
                    <td className={directory.cellMuted}>
                      <span className={styles.cellStrong}>{t("selectedCount", { count: item.selected })}</span>
                      <span className={styles.subtle}>{t("answeredSplit", { answered: item.answered, unanswered: item.unanswered })}</span>
                    </td>
                    <td>
                      <div className={styles.statusCell}>
                        {badge(item)}
                        {result(item) ? <span className={styles.subtle}>{result(item)}</span> : null}
                        <Link className={styles.rowAction} href={href(item)} aria-label={t("openFor", { name: item.studentName })}>
                          {item.markingStatus === "marked" ? t("view") : t("mark")}
                          <ChevronRight aria-hidden="true" size={14} />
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
                <li key={item.attemptId}>
                  {item.markingStatus === "awaiting" || item.markingStatus === "in_progress" ? (
                    <label className={styles.mobileCheck}>
                      <input
                        type="checkbox"
                        checked={selected.includes(item.attemptId)}
                        onChange={() => toggle(item.attemptId)}
                        aria-label={t("bulkMark.selectOne", { name: item.studentName })}
                      />
                    </label>
                  ) : null}
                  <Link className={directory.mobileCard} href={href(item)} aria-label={t("openFor", { name: item.studentName })}>
                    <div className={styles.mobileHead}>
                      <p className={team.personName}>{item.studentName}</p>
                      {badge(item)}
                    </div>
                    <dl className={directory.mobileFacts}>
                      <div><dt>{t("subject")}</dt><dd>{item.subjectName}</dd></div>
                      <div><dt>{t("paper")}</dt><dd>{paperName(item.paperTitle, item.paperYear)}</dd></div>
                      <div><dt>{t("submitted")}</dt><dd>{when(item.submittedAt)}</dd></div>
                      <div><dt>{t("answers")}</dt><dd>{t("selectedCount", { count: item.selected })} · {t("answeredSplit", { answered: item.answered, unanswered: item.unanswered })}</dd></div>
                    </dl>
                    {result(item) ? <p className={styles.subtle}>{result(item)}</p> : null}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
          {queue.pageCount > 1 ? (
            <nav className={directory.pager} aria-label={t("pagination.label")}>
              {queue.page > 1 ? (
                <Link className={team.secondary} href={pageHref(queue.page - 1)} rel="prev"><ChevronLeft aria-hidden="true" size={16} />{t("pagination.previous")}</Link>
              ) : (
                <span className={cn(team.secondary, directory.pagerDisabled)} aria-disabled="true"><ChevronLeft aria-hidden="true" size={16} />{t("pagination.previous")}</span>
              )}
              <ol className={directory.pagerPages}>
                {studentPageWindow(queue.page, queue.pageCount).map((n, i) =>
                  n === null ? (
                    <li key={`gap-${i}`} className={directory.pagerGap} aria-hidden="true">…</li>
                  ) : (
                    <li key={n}>
                      <Link
                        className={cn(directory.pagerPage, n === queue.page && directory.pagerCurrent)}
                        href={pageHref(n)}
                        aria-current={n === queue.page ? "page" : undefined}
                        aria-label={t("pagination.page", { page: n, count: queue.pageCount })}
                      >
                        {n}
                      </Link>
                    </li>
                  ),
                )}
              </ol>
              <span className={directory.pagerStatus}>{t("pagination.status", { page: queue.page, count: queue.pageCount })}</span>
              {queue.page < queue.pageCount ? (
                <Link className={team.secondary} href={pageHref(queue.page + 1)} rel="next">{t("pagination.next")}<ChevronRight aria-hidden="true" size={16} /></Link>
              ) : (
                <span className={cn(team.secondary, directory.pagerDisabled)} aria-disabled="true">{t("pagination.next")}<ChevronRight aria-hidden="true" size={16} /></span>
              )}
            </nav>
          ) : null}
        </>
      )}

      <TheoryAutoBulkDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => void confirmQueue()}
        pending={bulkPending}
        processingEnabled={Boolean(processing?.processingEnabled)}
        mode={dialogMode}
        preview={preview}
        outcomeGroups={outcomeGroups}
      />
    </div>
  );
}
