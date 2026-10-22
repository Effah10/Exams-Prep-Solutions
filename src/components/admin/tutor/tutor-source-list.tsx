"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { ChevronDown, FileText, Plus, Search, Trash2 } from "lucide-react";
import { useEffect, useState, useTransition } from "react";

import { AdminSelect, type AdminSelectOption } from "@/components/admin/content/admin-select";
import { ConfirmDialog } from "@/components/admin/content/exam-paper-ui";
import { deleteTutorDeskItemAction, deleteUnusedTutorCurriculumFileAction } from "@/lib/admin/tutor-desk-actions";
import { Button } from "@/components/ui/button";
import { COUNTRIES } from "@/lib/constants/countries";
import { displayCountryName } from "@/i18n/display";
import { TUTOR_SOURCE_PAGE_SIZE, type TutorSourceFilters } from "@/lib/tutor/knowledge/desk-state.ts";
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

export function TutorSourceList({
  items,
  total,
  page,
  filters,
  subjects,
  basePath,
  canEdit,
  failed,
}: {
  items: TutorSourceListItem[] | null;
  total: number;
  page: number;
  filters: TutorSourceFilters;
  subjects: { id: string; name: string }[];
  basePath: string;
  canEdit: boolean;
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
  if (filters.q !== querySource) {
    setQuerySource(filters.q);
    setQuery(filters.q);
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
    ...subjects.map((subject) => ({ value: subject.id, label: subject.name })),
  ];
  const choice = (value: string, label: string): AdminSelectOption => ({ value, label });
  const rows = items ?? [];
  const from = total === 0 ? 0 : (page - 1) * TUTOR_SOURCE_PAGE_SIZE + 1;
  const to = total === 0 ? 0 : from + rows.length - 1;
  const pages = Math.max(1, Math.ceil(total / TUTOR_SOURCE_PAGE_SIZE));
  const named = (options: readonly { value: string; labelKey: string }[], current: string) => {
    const list = options.map((option) => choice(option.value, t(option.labelKey as "curricula.wassce")));
    if (current && !list.some((option) => option.value === current)) list.push(choice(current, current));
    return [choice("", t("filters.all")), ...list];
  };

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div>
          <h1 className={styles.title}>{t("title")}</h1>
          <p className={styles.subtitle}>{t("subtitle")}</p>
        </div>
        {canEdit ? (
          <Button href={`${basePath}/new`} variant="brand" shape="pill">
            <Plus aria-hidden="true" size={16} />
            <span>{t("add")}</span>
          </Button>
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
        <Filter id="tutor-subject" label={t("filters.subject")} value={filters.subject} options={subjectOptions} onChange={(subject) => push({ ...filters, subject }, 1)} />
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

      <section className={cn(styles.card, pending && styles.busy)} aria-busy={pending || undefined}>
        {failed || items === null ? (
          <p className={cn(team.status, team.statusError)} role="alert">{t("loadError")}</p>
        ) : rows.length === 0 ? (
          <p className={styles.empty}>{t("empty")}</p>
        ) : (
          <div className={styles.table}>
            <div className={styles.columns}>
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
              return (
                <div key={item.sourceId ?? item.originalId ?? item.curriculumFileId ?? title} className={styles.row}>
                  <Link className={styles.source} href={rowHref}>
                    <span className={styles.icon} data-kind={item.resourceKind ?? item.status}>
                      <FileText aria-hidden="true" size={16} />
                    </span>
                    <span>
                      <span className={styles.name}>{title}</span>
                      {item.rangeStart && item.rangeEnd ? <span className={styles.kind}>{t("pdfPageRange", { start: item.rangeStart, end: item.rangeEnd })}</span> : null}
                      {item.rowKind === "unused" ? <span className={styles.kind}>{t("unusedFile")}</span> : null}
                      {details === "saved" && item.rangeStart && item.rangeEnd ? <span className={styles.kind}>{t("savedDetails")}</span> : null}
                      {item.rowKind === "batch" && details === "unsaved" ? <span className={styles.kind}>{t("unsavedDetails")}</span> : null}
                      {item.rowKind === "batch" && details === "none" ? <span className={styles.kind}>{t("noSavedDetails")}</span> : null}
                      {kind ? <span className={styles.kind}>{t(`kind.${kind}`)}</span> : null}
                    </span>
                  </Link>
                  <span className={styles.subject}>{item.subjectId ? subjectName.get(item.subjectId) ?? t("subjectMissing") : t("subjectMissing")}</span>
                  <span className={styles.badge} data-status={item.status}>
                    <span className={styles.dot} aria-hidden="true" />
                    {t(`status.${item.status}`)}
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
                <button type="button" aria-label={t("previous")} disabled={page <= 1 || pending} onClick={() => push(filters, page - 1)}>‹</button>
                <span aria-current="page">{page}</span>
                <button type="button" aria-label={t("next")} disabled={page >= pages || pending} onClick={() => push(filters, page + 1)}>›</button>
              </div>
            ) : null}
          </div>
        ) : null}
        {pending ? <p className={styles.updating}>{t("updating")}</p> : null}
      </section>
      <ConfirmDialog
        open={deleteTarget !== null}
        title={deleteTarget?.rowKind === "unused" ? t("deleteUnusedTitle") : deleteTarget && (deleteTarget.status === "approved" || deleteTarget.status === "withdrawn" || deleteTarget.approvedNumber) ? t("protectedTitle") : t("deleteTitle")}
        description={deleteTarget ? t(deleteTarget.rowKind === "unused" ? "deleteUnusedBody" : deleteTarget.status === "approved" || deleteTarget.approvedNumber ? "protectedBody" : deleteTarget.status === "withdrawn" ? "historyBody" : "deleteBody", { name: deleteTarget.documentTitle || deleteTarget.originalFilename || t("untitled") }) : ""}
        cancelLabel={t("cancel")}
        confirmLabel={deleteTarget?.rowKind === "unused" ? t("deleteUnused") : deleteTarget && (deleteTarget.status === "approved" || deleteTarget.approvedNumber) ? t("withdraw") : t("delete")}
        pendingLabel={t("deleting")}
        tone="danger"
        pending={deleting}
        confirmDisabled={!deleteTarget || deleteTarget.status === "withdrawn" || Boolean(deleteTarget.approvedNumber && deleteTarget.status !== "approved")}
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
      const name = deleteTarget.documentTitle || deleteTarget.originalFilename || t("untitled");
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
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: AdminSelectOption[];
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <label className={team.filterLabel} id={`${id}-label`} htmlFor={id}>{label}</label>
      <AdminSelect id={id} labelId={`${id}-label`} value={value} options={options} onChange={onChange} />
    </div>
  );
}
