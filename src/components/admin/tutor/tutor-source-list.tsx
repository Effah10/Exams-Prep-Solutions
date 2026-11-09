"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { ChevronDown, FileText, Plus, Search, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState, useTransition } from "react";

import { AdminSelect, type AdminSelectOption } from "@/components/admin/content/admin-select";
import { ConfirmDialog } from "@/components/admin/content/exam-paper-ui";
import { deleteTutorDeskItemAction, deleteUnusedTutorCurriculumFileAction } from "@/lib/admin/tutor-desk-actions";
import {
  approveTutorKnowledgeVersionsBulkAction,
  withdrawTutorCurriculumDocumentAction,
} from "@/lib/admin/tutor-knowledge-actions";
import { Button } from "@/components/ui/button";
import { COUNTRIES } from "@/lib/constants/countries";
import { displayCountryName } from "@/i18n/display";
import {
  applyTutorBulkApproveToRow,
  summarizeTutorBulkApprove,
  tutorBulkApproveEligible,
  tutorBulkApproveRetryTargets,
  tutorBulkApproveSelectionKey,
  tutorBulkApproveTarget,
  type TutorBulkApproveTarget,
} from "@/lib/tutor/knowledge/bulk-approve.ts";
import { TUTOR_SOURCE_PAGE_SIZE, tutorSourceCoverageLabel, type TutorSourceFilters, type TutorSourceSort } from "@/lib/tutor/knowledge/desk-state.ts";
import { tutorSubjectSearchAliases } from "@/lib/tutor/knowledge/subject-search.ts";
import { TUTOR_CURRICULUM_OPTIONS, TUTOR_LEVEL_OPTIONS } from "@/lib/tutor/knowledge/scope-options.ts";
import type { TutorSourceListItem } from "@/lib/tutor/knowledge/desk-parse.ts";
import { cn } from "@/utils/cn";
import team from "@/components/admin/admin-team.module.css";
import content from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/tutor/tutor-source.module.css";

function listHref(basePath: string, next: TutorSourceFilters, nextPage: number) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(next)) {
    if (value) params.set(key, value);
  }
  if (nextPage > 1) params.set("page", String(nextPage));
  const queryString = params.toString();
  return queryString ? `${basePath}?${queryString}` : basePath;
}

function selectionFingerprint(filters: TutorSourceFilters, page: number) {
  return JSON.stringify({ ...filters, page });
}

export function TutorSourceList({
  items,
  total,
  page,
  filters,
  subjects,
  basePath,
  canEdit,
  canPublish,
  failed,
}: {
  items: TutorSourceListItem[] | null;
  total: number;
  page: number;
  filters: TutorSourceFilters;
  subjects: { id: string; name: string; isActive?: boolean }[];
  basePath: string;
  canEdit: boolean;
  canPublish: boolean;
  failed: boolean;
}) {
  const t = useTranslations("admin.tutorSources");
  const locale = useLocale();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [moreOpen, setMoreOpen] = useState(Boolean(filters.kind || filters.language || filters.country || filters.curriculum || filters.level));
  const [deleteTarget, setDeleteTarget] = useState<TutorSourceListItem | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [query, setQuery] = useState(filters.q);
  const [querySource, setQuerySource] = useState(filters.q);
  const [rows, setRows] = useState<TutorSourceListItem[]>(items ?? []);
  const [rowsSource, setRowsSource] = useState(items);
  const [selected, setSelected] = useState<Record<string, TutorBulkApproveTarget>>({});
  const [selectionScope, setSelectionScope] = useState(selectionFingerprint(filters, page));
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [approving, setApproving] = useState(false);
  const [pendingKeys, setPendingKeys] = useState<Record<string, true>>({});
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkSummary, setBulkSummary] = useState<{ approvedCount: number; failedCount: number } | null>(null);
  const [failedReasons, setFailedReasons] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState<Record<string, true>>({});

  if (filters.q !== querySource) {
    setQuerySource(filters.q);
    setQuery(filters.q);
  }
  if (items !== rowsSource) {
    setRowsSource(items);
    setRows(items ?? []);
  }

  const scopeKey = selectionFingerprint(filters, page);
  if (scopeKey !== selectionScope) {
    setSelectionScope(scopeKey);
    setSelected({});
    setConfirmOpen(false);
    setReviewed(false);
    setBulkError(null);
    setBulkSummary(null);
    setFailedReasons({});
  }

  function push(next: TutorSourceFilters, nextPage = 1) {
    startTransition(() => {
      router.push(listHref(basePath, next, nextPage));
    });
  }

  useEffect(() => {
    if (query === filters.q) return;
    const timer = window.setTimeout(() => {
      startTransition(() => {
        router.push(listHref(basePath, { ...filters, q: query }, 1));
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query, filters, router, basePath, startTransition]);

  const subjectName = new Map(subjects.map((subject) => [subject.id, subject.name]));
  const subjectOptions: AdminSelectOption[] = [
    { value: "", label: t("filters.all") },
    ...subjects.map((subject) => ({
      value: subject.id,
      label: subject.name,
      tag: subject.isActive === false ? t("subjectInactive") : undefined,
      aliases: tutorSubjectSearchAliases(subject.name),
    })),
  ];
  const choice = (value: string, label: string): AdminSelectOption => ({ value, label });
  const from = total === 0 ? 0 : (page - 1) * TUTOR_SOURCE_PAGE_SIZE + 1;
  const to = total === 0 ? 0 : from + rows.length - 1;
  const pages = Math.max(1, Math.ceil(total / TUTOR_SOURCE_PAGE_SIZE));
  const named = (options: readonly { value: string; labelKey: string }[], current: string) => {
    const list = options.map((option) => choice(option.value, t(option.labelKey as "curricula.wassce")));
    if (current && !list.some((option) => option.value === current)) list.push(choice(current, current));
    return [choice("", t("filters.all")), ...list];
  };

  const eligible = useMemo(() => rows.flatMap((item) => {
    const target = tutorBulkApproveTarget(item);
    return target ? [target] : [];
  }), [rows]);
  const selectedList = Object.values(selected);
  const selectedCount = selectedList.length;
  const allEligibleSelected = eligible.length > 0 && eligible.every((item) => selected[tutorBulkApproveSelectionKey(item)]);
  const showBulk = canPublish && (eligible.length > 0 || selectedCount > 0 || bulkSummary !== null);

  function toggleTarget(target: TutorBulkApproveTarget, on: boolean) {
    const key = tutorBulkApproveSelectionKey(target);
    setSelected((current) => {
      const next = { ...current };
      if (on) next[key] = target;
      else delete next[key];
      return next;
    });
    setBulkSummary(null);
    setBulkError(null);
  }

  function toggleSelectAll(on: boolean) {
    setSelected((current) => {
      const next = { ...current };
      for (const target of eligible) {
        const key = tutorBulkApproveSelectionKey(target);
        if (on) next[key] = target;
        else delete next[key];
      }
      return next;
    });
    setBulkSummary(null);
    setBulkError(null);
  }

  function bulkErrorText(code: string) {
    if (code === "forbidden") return t("bulk.errors.forbidden");
    if (code === "stale") return t("bulk.errors.stale");
    if (code === "busy") return t("bulk.errors.busy");
    if (code === "invalid" || code === "empty") return t("bulk.errors.invalid");
    if (code === "approved_exists") return t("bulk.errors.approvedExists");
    if (code === "incomplete") return t("bulk.errors.incomplete");
    if (code === "review") return t("bulk.errors.review");
    if (code === "immutable") return t("bulk.errors.immutable");
    return t("bulk.errors.generic");
  }

  async function runBulkApprove(targets: TutorBulkApproveTarget[]) {
    if (approving || targets.length === 0) return;
    const pending = Object.fromEntries(targets.map((target) => [tutorBulkApproveSelectionKey(target), true as const]));
    setApproving(true);
    setPendingKeys(pending);
    setBulkError(null);
    setBulkSummary(null);
    setFailedReasons({});
    const result = await approveTutorKnowledgeVersionsBulkAction(targets);
    setApproving(false);
    setPendingKeys({});
    if (result.status === "error") {
      setBulkError(bulkErrorText(result.code));
      return;
    }
    const summary = summarizeTutorBulkApprove(result.results);
    setBulkSummary({ approvedCount: summary.approvedCount, failedCount: summary.failedCount });
    // Approved only after each server-confirmed success; failed rows stay draft with reasons.
    setRows((current) => {
      let next = current;
      for (const item of summary.approved) {
        next = next.map((row) => applyTutorBulkApproveToRow(row, item));
      }
      return next;
    });
    const reasons: Record<string, string> = {};
    for (const item of summary.failed) {
      reasons[tutorBulkApproveSelectionKey(item)] = bulkErrorText(item.code);
    }
    setFailedReasons(reasons);
    setSelected(
      Object.fromEntries(
        tutorBulkApproveRetryTargets(summary.failed).map((target) => [tutorBulkApproveSelectionKey(target), target]),
      ),
    );
    setConfirmOpen(false);
    setReviewed(false);
    startTransition(() => router.refresh());
  }

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div>
          <h1 className={styles.title}>{t("title")}</h1>
          <p className={styles.subtitle}>{t("subtitle")}</p>
        </div>
        {canEdit ? (
          <div className={styles.actions}>
            <Button href={`${basePath}/import`} variant="secondary" shape="pill">
              <span>{t("bulkImport.nav")}</span>
            </Button>
            <Button href={`${basePath}/new`} variant="brand" shape="pill">
              <Plus aria-hidden="true" size={16} />
              <span>{t("add")}</span>
            </Button>
          </div>
        ) : null}
      </header>

      <form className={cn(styles.card, styles.filters)} role="search" aria-label={t("filters.label")} onSubmit={(event) => event.preventDefault()}>
        <div className={styles.search}>
          <label className={team.filterLabel} htmlFor="tutor-q">{t("filters.search")}</label>
          <div className={styles.searchBox}>
            <Search aria-hidden="true" size={16} />
            <input id="tutor-q" className={content.input} value={query} maxLength={120} placeholder={t("filters.searchPlaceholder")} onChange={(event) => setQuery(event.target.value)} />
          </div>
        </div>
        <Filter id="tutor-subject" label={t("filters.subject")} value={filters.subject} options={subjectOptions} search={{ label: t("searchSubjects"), noMatches: t("noSubjectMatches"), searchFrom: 0 }} onChange={(subject) => push({ ...filters, subject }, 1)} />
        <Filter
          id="tutor-status"
          label={t("filters.status")}
          value={filters.status}
          options={[
            choice("", t("filters.all")),
            choice("staged", t("status.staged")),
            choice("draft", t("status.draft")),
            choice("approved", t("status.approved")),
            choice("withdrawn", t("status.withdrawn")),
          ]}
          onChange={(status) => push({ ...filters, status }, 1)}
        />
        <Filter
          id="tutor-sort"
          label={t("filters.sort.label")}
          value={filters.sort}
          options={[
            choice("newest", t("filters.sort.newest")),
            choice("oldest", t("filters.sort.oldest")),
            choice("updated", t("filters.sort.updated")),
            choice("title_asc", t("filters.sort.titleAsc")),
            choice("title_desc", t("filters.sort.titleDesc")),
          ]}
          onChange={(sort) => push({ ...filters, sort: sort as TutorSourceSort }, 1)}
        />
        <div className={styles.moreToggle}>
          <button
            type="button"
            className={styles.moreButton}
            aria-expanded={moreOpen}
            aria-controls="tutor-more-filters"
            title={t("filters.more")}
            onClick={() => setMoreOpen((open) => !open)}
          >
            <ChevronDown aria-hidden="true" size={16} />
            <span className="sr-only">{t("filters.more")}</span>
          </button>
        </div>
        {moreOpen ? (
          <div id="tutor-more-filters" className={cn(styles.moreGrid, styles.span)}>
            <Filter
              id="tutor-kind"
              label={t("filters.kind")}
              value={filters.kind}
              options={[choice("", t("filters.all")), choice("syllabus_objective", t("kind.syllabus")), choice("teaching_explanation", t("kind.teaching"))]}
              onChange={(kind) => push({ ...filters, kind }, 1)}
            />
            <Filter
              id="tutor-language"
              label={t("filters.language")}
              value={filters.language}
              options={[choice("", t("filters.all")), choice("en", t("languages.en")), choice("fr", t("languages.fr")), choice("it", t("languages.it"))]}
              onChange={(language) => push({ ...filters, language }, 1)}
            />
            <Filter id="tutor-country" label={t("country")} value={filters.country} options={[choice("", t("filters.all")), ...COUNTRIES.map((country) => choice(country.code, displayCountryName(country.code, locale)))]} onChange={(country) => push({ ...filters, country }, 1)} />
            <Filter id="tutor-curriculum" label={t("curriculum")} value={filters.curriculum} options={named(TUTOR_CURRICULUM_OPTIONS, filters.curriculum)} onChange={(curriculum) => push({ ...filters, curriculum }, 1)} />
            <Filter id="tutor-level" label={t("level")} value={filters.level} options={named(TUTOR_LEVEL_OPTIONS, filters.level)} onChange={(level) => push({ ...filters, level }, 1)} />
          </div>
        ) : null}
      </form>

      {showBulk ? (
        <div className={cn(styles.card, styles.bulkBar)} aria-live="polite">
          <div className={styles.bulkMeta}>
            <label className={styles.bulkSelectAll}>
              <input
                type="checkbox"
                checked={allEligibleSelected}
                disabled={approving || eligible.length === 0}
                onChange={(event) => toggleSelectAll(event.target.checked)}
              />
              <span>{t("bulk.selectAllPage")}</span>
            </label>
            <span>{t("bulk.selectedCount", { count: selectedCount })}</span>
          </div>
          <div className={styles.bulkActions}>
            {bulkSummary ? (
              <p className={styles.bulkResult}>
                {t("bulk.result", { approved: bulkSummary.approvedCount, failed: bulkSummary.failedCount })}
              </p>
            ) : null}
            {bulkError ? <p className={cn(team.status, team.statusError)} role="alert">{bulkError}</p> : null}
            <Button
              type="button"
              variant="brand"
              disabled={selectedCount === 0 || approving || pending}
              pending={approving}
              pendingLabel={t("bulk.approving")}
              onClick={() => {
                setReviewed(false);
                setBulkError(null);
                setConfirmOpen(true);
              }}
            >
              {selectedCount > 0 && Object.keys(failedReasons).length === selectedCount ? t("bulk.retryFailed") : t("bulk.approveSelected")}
            </Button>
          </div>
        </div>
      ) : null}

      <section className={cn(styles.card, pending && styles.busy)} aria-busy={pending || approving || undefined}>
        {failed || items === null ? (
          <p className={cn(team.status, team.statusError)} role="alert">{t("loadError")}</p>
        ) : rows.length === 0 ? (
          <p className={styles.empty}>{t("empty")}</p>
        ) : (
          <div className={styles.table} data-bulk={canPublish || undefined}>
            <div className={styles.columns}>
              {canPublish ? <span className={styles.selectCol}>{t("bulk.columnSelect")}</span> : null}
              <span>{t("columns.source")}</span>
              <span>{t("columns.subject")}</span>
              <span>{t("columns.status")}</span>
              <span>{t("columns.action")}</span>
            </div>
            {rows.map((item) => {
              const rowHref = item.rowKind === "unused" && item.curriculumFileId
                ? `${basePath}/curriculum/${item.curriculumFileId}`
                : item.sourceId ? `${basePath}/${item.sourceId}` : item.originalId ? `${basePath}/original/${item.originalId}` : basePath;
              const title = item.rowKind === "unused" ? item.originalFilename || t("unusedFile") : item.documentTitle || item.originalFilename || t("untitled");
              const kind = item.resourceKind === "syllabus_objective" ? "syllabus" : item.resourceKind === "teaching_explanation" ? "teaching" : null;
              const details = item.rowKind === "unused" ? "none" : item.details;
              const target = tutorBulkApproveTarget(item);
              const selectKey = target
                ? tutorBulkApproveSelectionKey(target)
                : item.status === "draft" && item.draftVersionId && item.draftSha
                  ? tutorBulkApproveSelectionKey({ versionId: item.draftVersionId, expectedRevision: item.draftSha })
                  : item.approvedVersionId
                    ? `approved:${item.approvedVersionId}`
                    : null;
              const checked = Boolean(selectKey && selected[selectKey]);
              const failReason = selectKey ? failedReasons[selectKey] : null;
              const rowPending = Boolean(selectKey && pendingKeys[selectKey]);
              const statusLabel = rowPending ? t("bulk.rowApproving") : t(`status.${item.status}`);
              const statusValue = rowPending ? "approving" : item.status;
              const coverage = item.rowKind === "unused" ? null : tutorSourceCoverageLabel(item);
              const rowKey = item.sourceId ?? item.originalId ?? item.curriculumFileId ?? title;
              const fragments = item.fragments ?? [];
              const canExpand = fragments.length > 1 || (coverage?.gaps.length ?? 0) > 0 || item.mixedStatus === true;
              const isOpen = Boolean(expanded[rowKey]);
              return (
                <div key={rowKey} className={styles.row}>
                  {canPublish ? (
                    <span className={styles.selectCol}>
                      {target && tutorBulkApproveEligible(item) ? (
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={approving}
                          aria-label={t("bulk.selectRow", { title })}
                          onChange={(event) => toggleTarget(target, event.target.checked)}
                        />
                      ) : (
                        <span className={styles.selectPlaceholder} aria-hidden="true" />
                      )}
                    </span>
                  ) : null}
                  <div className={styles.sourceBlock}>
                    <Link className={styles.source} href={rowHref}>
                      <span className={styles.icon} data-kind={item.resourceKind ?? item.status}>
                        <FileText aria-hidden="true" size={16} />
                      </span>
                      <span>
                        <span className={styles.name}>{title}</span>
                        {coverage ? (
                          <span className={styles.kind}>
                            {coverage.extractedComplete
                              ? t("pdfPageRange", { start: coverage.start, end: coverage.end })
                              : t("pdfPageRangePartial", { start: coverage.start, end: coverage.end })}
                            {coverage.fullyApproved
                              ? ` · ${t("coverageFullyApproved")}`
                              : item.approvedCoverage?.start && item.approvedCoverage?.end
                                ? ` · ${t("coverageApprovedSpan", { start: item.approvedCoverage.start, end: item.approvedCoverage.end })}`
                                : ` · ${t("coverageExtracted")}`}
                          </span>
                        ) : null}
                        {coverage && coverage.gaps.length > 0 ? (
                          <span className={styles.kindSubtle}>
                            {t("coverageGaps", {
                              gaps: coverage.gaps.map((gap) => `${gap.start}–${gap.end}`).join(", "),
                            })}
                          </span>
                        ) : null}
                        {coverage && (coverage.rangeCount ?? 0) > 1 ? (
                          <span className={styles.kindSubtle}>{t("coverageRangesNote", { count: coverage.rangeCount ?? 0 })}</span>
                        ) : null}
                        {item.mixedStatus ? (
                          <span className={styles.kindSubtle}>
                            {t("coverageMixedStatus")}
                            {item.approvedCoverage?.start && item.approvedCoverage?.end
                              ? ` · ${t("coverageApprovedSpan", {
                                start: item.approvedCoverage.start,
                                end: item.approvedCoverage.end,
                              })}`
                              : null}
                            {coverage && coverage.gaps.length > 0
                              ? ` · ${t("coverageGaps", {
                                gaps: coverage.gaps.map((gap) => `${gap.start}–${gap.end}`).join(", "),
                              })}`
                              : item.extractedCoverage?.start && item.extractedCoverage?.end
                                && item.approvedCoverage?.start && item.approvedCoverage?.end
                                && (item.approvedCoverage.start > item.extractedCoverage.start
                                  || item.approvedCoverage.end < item.extractedCoverage.end)
                                ? ` · ${t("coveragePartialDetail", {
                                  approved: `${item.approvedCoverage.start}–${item.approvedCoverage.end}`,
                                  pending: [
                                    item.approvedCoverage.start > item.extractedCoverage.start
                                      ? `${item.extractedCoverage.start}–${item.approvedCoverage.start - 1}`
                                      : null,
                                    item.approvedCoverage.end < item.extractedCoverage.end
                                      ? `${item.approvedCoverage.end + 1}–${item.extractedCoverage.end}`
                                      : null,
                                  ].filter(Boolean).join(", "),
                                })}`
                                : null}
                          </span>
                        ) : null}
                        {item.rowKind === "unused" ? <span className={styles.kind}>{t("unusedFile")}</span> : null}
                        {details === "saved" ? <span className={styles.kind}>{t("savedDetails")}</span> : null}
                        {item.rowKind === "batch" && details === "unsaved" ? <span className={styles.kind}>{t("unsavedDetails")}</span> : null}
                        {item.rowKind === "batch" && details === "none" ? <span className={styles.kind}>{t("noSavedDetails")}</span> : null}
                        {kind ? <span className={styles.kind}>{t(`kind.${kind}`)}</span> : null}
                        {failReason ? <span className={styles.bulkFail} role="status">{failReason}</span> : null}
                      </span>
                    </Link>
                    {canExpand ? (
                      <button
                        type="button"
                        className={styles.linkButton}
                        aria-expanded={isOpen}
                        onClick={() => setExpanded((current) => {
                          const next = { ...current };
                          if (isOpen) delete next[rowKey];
                          else next[rowKey] = true;
                          return next;
                        })}
                      >
                        {isOpen ? t("hideFragments") : t("showFragments", { count: Math.max(fragments.length, coverage?.rangeCount ?? 0) })}
                      </button>
                    ) : null}
                    {isOpen && fragments.length > 0 ? (
                      <ul className={styles.fragmentList}>
                        {fragments.map((fragment, index) => (
                          <li key={`${fragment.originalId ?? fragment.sourceId ?? index}-${fragment.rangeStart ?? 0}`}>
                            {fragment.rangeStart && fragment.rangeEnd
                              ? t("pdfPageRange", { start: fragment.rangeStart, end: fragment.rangeEnd })
                              : t("untitled")}
                            {" · "}
                            {fragment.status ? t(`status.${fragment.status}`) : t("status.staged")}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                  <span className={styles.subject}>{item.subjectId ? subjectName.get(item.subjectId) ?? t("subjectMissing") : t("subjectMissing")}</span>
                  <span className={styles.badge} data-status={item.mixedStatus ? "mixed" : statusValue} aria-live={rowPending ? "polite" : undefined}>
                    <span className={styles.dot} aria-hidden="true" />
                    {item.mixedStatus && !rowPending ? t("status.mixed") : statusLabel}
                  </span>
                  <span className={styles.rowActions}>
                    <Link className={styles.openButton} href={rowHref}>{t("open")}</Link>
                    {canEdit ? (
                      <button
                        type="button"
                        className={styles.iconButton}
                        aria-label={t("delete")}
                        title={t("delete")}
                        onClick={() => {
                          setDeleteError(null);
                          setDeleteTarget(item);
                        }}
                      >
                        <Trash2 aria-hidden="true" size={16} />
                      </button>
                    ) : null}
                  </span>
                </div>
              );
            })}
          </div>
        )}
        {items && total > 0 ? (
          <div className={styles.range}>
            <span>{t("range", { from, to, count: total })}</span>
            {pages > 1 ? (
              <div className={styles.pager}>
                <button type="button" aria-label={t("previous")} disabled={page <= 1 || pending || approving} onClick={() => push(filters, page - 1)}>‹</button>
                <span aria-current="page">{page}</span>
                <button type="button" aria-label={t("next")} disabled={page >= pages || pending || approving} onClick={() => push(filters, page + 1)}>›</button>
              </div>
            ) : null}
          </div>
        ) : null}
        {pending ? <p className={styles.updating}>{t("updating")}</p> : null}
      </section>
      <ConfirmDialog
        open={confirmOpen}
        title={t("bulk.confirmTitle")}
        description={t("bulk.confirmBody")}
        cancelLabel={t("cancel")}
        confirmLabel={t("bulk.confirmApprove")}
        pendingLabel={t("bulk.approving")}
        pending={approving}
        confirmDisabled={!reviewed || selectedCount === 0}
        error={bulkError}
        onCancel={() => {
          if (!approving) setConfirmOpen(false);
        }}
        onConfirm={() => void runBulkApprove(selectedList)}
      >
        <ul className={styles.bulkConfirmList}>
          {selectedList.map((target) => (
            <li key={tutorBulkApproveSelectionKey(target)}>
              <strong>{target.documentTitle}</strong>
              <span>
                {target.draftNumber ? t("bulk.revisionNumber", { number: target.draftNumber }) : t("bulk.revision")}
                {" · "}
                <code>{target.expectedRevision.slice(0, 12)}…</code>
              </span>
            </li>
          ))}
        </ul>
        <label className={styles.bulkReview}>
          <input type="checkbox" checked={reviewed} disabled={approving} onChange={(event) => setReviewed(event.target.checked)} />
          <span>{t("bulk.reviewedConfirm")}</span>
        </label>
      </ConfirmDialog>
      <ConfirmDialog
        open={deleteTarget !== null}
        title={
          deleteTarget?.rowKind === "unused"
            ? t("deleteUnusedTitle")
            : deleteTarget && deleteTarget.curriculumFileId && (deleteTarget.mixedStatus || deleteTarget.status === "approved" || Boolean(deleteTarget.approvedNumber))
              ? t("withdrawDocumentTitle")
              : deleteTarget && (deleteTarget.status === "approved" || deleteTarget.status === "withdrawn" || deleteTarget.approvedNumber)
                ? t("protectedTitle")
                : t("deleteTitle")
        }
        description={
          deleteTarget
            ? t(
              deleteTarget.rowKind === "unused"
                ? "deleteUnusedBody"
                : deleteTarget.curriculumFileId && (deleteTarget.mixedStatus || deleteTarget.status === "approved" || Boolean(deleteTarget.approvedNumber))
                  ? "withdrawDocumentBody"
                  : deleteTarget.status === "approved" || deleteTarget.approvedNumber
                    ? "protectedBody"
                    : deleteTarget.status === "withdrawn"
                      ? "historyBody"
                      : "deleteBody",
              { name: deleteTarget.documentTitle || deleteTarget.originalFilename || t("untitled") },
            )
            : ""
        }
        cancelLabel={t("cancel")}
        confirmLabel={
          deleteTarget?.rowKind === "unused"
            ? t("deleteUnused")
            : deleteTarget && deleteTarget.curriculumFileId && (deleteTarget.mixedStatus || deleteTarget.status === "approved" || Boolean(deleteTarget.approvedNumber))
              ? t("withdrawDocument")
              : deleteTarget && (deleteTarget.status === "approved" || deleteTarget.approvedNumber)
                ? t("withdraw")
                : t("delete")
        }
        pendingLabel={t("deleting")}
        tone="danger"
        pending={deleting}
        confirmDisabled={
          !deleteTarget
          || deleteTarget.status === "withdrawn"
          || Boolean(deleteTarget.approvedNumber && deleteTarget.status !== "approved" && !deleteTarget.mixedStatus && !deleteTarget.curriculumFileId)
        }
        error={deleteError}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        onConfirm={() => void removeTarget()}
      />
    </div>
  );

  async function removeTarget() {
    if (!deleteTarget || deleting) return;
    const name = deleteTarget.documentTitle || deleteTarget.originalFilename || t("untitled");
    const documentWithdraw = Boolean(
      deleteTarget.curriculumFileId
      && (deleteTarget.mixedStatus || deleteTarget.status === "approved" || deleteTarget.approvedNumber)
      && deleteTarget.rowKind !== "unused",
    );
    if (documentWithdraw && deleteTarget.curriculumFileId) {
      if (!canPublish) {
        setDeleteError(t("withdrawDocumentDisabled"));
        return;
      }
      setDeleting(true);
      setDeleteError(null);
      const result = await withdrawTutorCurriculumDocumentAction(
        deleteTarget.curriculumFileId,
        `Withdraw document from active library: ${name}`,
      );
      setDeleting(false);
      if (result.status === "error") {
        setDeleteError(
          result.code === "not_found"
            ? t("withdrawDocumentDisabled")
            : result.code === "forbidden"
              ? t("errors.forbidden")
              : result.code === "busy"
                ? t("errors.busy")
                : t("errors.generic"),
        );
        return;
      }
      setDeleteTarget(null);
      startTransition(() => router.refresh());
      return;
    }
    if (deleteTarget.status === "approved" || deleteTarget.approvedNumber) {
      const href = deleteTarget.sourceId ? `${basePath}/${deleteTarget.sourceId}` : basePath;
      setDeleteTarget(null);
      router.push(href);
      return;
    }
    if (deleteTarget.status === "withdrawn") return;
    setDeleting(true);
    setDeleteError(null);
    const result = deleteTarget.rowKind === "unused" && deleteTarget.curriculumFileId
      ? await deleteUnusedTutorCurriculumFileAction(deleteTarget.curriculumFileId)
      : await deleteTutorDeskItemAction({
        sourceId: deleteTarget.sourceId,
        originalId: deleteTarget.sourceId ? null : deleteTarget.originalId,
      });
    setDeleting(false);
    if (result.status === "error") {
      setDeleteError(result.code === "held" ? t("errors.held") : result.code === "busy" ? t("errors.busy") : result.code === "protected" ? t(deleteTarget.rowKind === "unused" ? "deleteUnusedProtected" : "protectedBody", { name }) : t("errors.generic"));
      return;
    }
    setDeleteTarget(null);
    startTransition(() => router.refresh());
  }
}

function Filter({
  id,
  label,
  value,
  options,
  search,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: AdminSelectOption[];
  search?: { label: string; noMatches: string; searchFrom?: number };
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <label className={team.filterLabel} id={`${id}-label`} htmlFor={id}>{label}</label>
      <AdminSelect id={id} labelId={`${id}-label`} value={value} options={options} search={search} onChange={onChange} />
    </div>
  );
}
