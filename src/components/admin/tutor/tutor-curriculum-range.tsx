"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";

import { ConfirmDialog } from "@/components/admin/content/exam-paper-ui";
import { deleteUnusedTutorCurriculumFileAction, extractTutorCurriculumRangeAction } from "@/lib/admin/tutor-desk-actions";
import { Button } from "@/components/ui/button";
import team from "@/components/admin/admin-team.module.css";
import content from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/tutor/tutor-source.module.css";
import { adminRoutes } from "@/lib/constants/routes";
import { curriculumRangeChoice, curriculumRangeProblem, type TutorCurriculumSpan } from "@/lib/tutor/knowledge/curriculum-range.ts";
import { TUTOR_MAX_CURRICULUM_PAGES } from "@/lib/tutor/knowledge/limits.ts";
import { cn } from "@/utils/cn";

function errorKey(code: string) {
  const known = ["invalid", "forbidden", "unavailable", "encrypted", "scanned", "malformed", "timeout", "unsupported", "configuration", "duplicate", "range", "not_found", "immutable", "busy"];
  return (known.includes(code) ? `errors.${code}` : "errors.invalid") as "errors.invalid";
}

export function TutorCurriculumRange({
  fileId,
  filename,
  pageCount,
  ranges = [],
  suggestion = null,
  sourceId = null,
  canDelete = false,
  extract,
  hrefFor,
}: {
  fileId: string;
  filename: string;
  pageCount: number;
  ranges?: readonly TutorCurriculumSpan[];
  suggestion?: { start: number; end: number } | null;
  sourceId?: string | null;
  canDelete?: boolean;
  extract?: (pageStart: number, pageEnd: number) => Promise<{ status: "ok"; originalId: string } | { status: "error"; code: string }>;
  hrefFor?: (originalId: string) => string;
}) {
  const t = useTranslations("admin.tutorSources");
  const router = useRouter();
  const [start, setStart] = useState(suggestion ? String(suggestion.start) : "1");
  const [end, setEnd] = useState(suggestion ? String(suggestion.end) : String(Math.min(pageCount, 40)));
  const [pending, setPending] = useState(false);
  const [extractingAll, setExtractingAll] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const nextRange = useMemo(() => suggestion ?? curriculumRangeChoice(pageCount, ranges, null), [pageCount, ranges, suggestion]);
  const canExtractAll = useMemo(() => {
    if (pageCount > TUTOR_MAX_CURRICULUM_PAGES) return false;
    return curriculumRangeChoice(pageCount, ranges, null) != null;
  }, [pageCount, ranges]);

  async function runExtract() {
    if (pending || extractingAll) return;
    const pageStart = Number(start);
    const pageEnd = Number(end);
    const problem = curriculumRangeProblem(pageCount, ranges, pageStart, pageEnd);
    if (problem) {
      setCode(problem);
      return;
    }
    setPending(true);
    setCode(null);
    const result = extract
      ? await extract(pageStart, pageEnd)
      : await extractTutorCurriculumRangeAction(fileId, pageStart, pageEnd, sourceId);
    if (result?.status !== "ok") {
      setPending(false);
      setCode(result?.code ?? "generic");
      return;
    }
    router.push(hrefFor ? hrefFor(result.originalId) : `${adminRoutes.tutorSources}/original/${result.originalId}`);
  }

  async function runExtractAll() {
    if (pending || extractingAll || !canExtractAll) return;
    setExtractingAll(true);
    setCode(null);
    let localRanges = [...ranges];
    let failedCode: string | null = null;
    while (true) {
      const range = curriculumRangeChoice(pageCount, localRanges, null);
      if (!range) break;
      const result = extract
        ? await extract(range.start, range.end)
        : await extractTutorCurriculumRangeAction(fileId, range.start, range.end, sourceId);
      if (result?.status !== "ok") {
        failedCode = result?.code ?? "generic";
        break;
      }
      localRanges = [...localRanges, { start: range.start, end: range.end }];
    }
    setExtractingAll(false);
    if (failedCode) setCode(failedCode);
    else router.refresh();
  }

  return (
    <form className={cn(styles.card, styles.page)} onSubmit={(event) => { event.preventDefault(); void runExtract(); }}>
      <h1 className={styles.title}>{filename}</h1>
      <p className={styles.note}>{t("curriculumStored")}</p>
      <p className={styles.note}>{t("rangePages", { count: pageCount })}</p>
      <p className={styles.note}>{t("extractMoreHelp")}</p>
      <p className={styles.note}>{t("rangeHelp")}</p>
      {ranges.length > 0 ? (
        <div>
          <h2 className={styles.title}>{t("extractedRanges")}</h2>
          <ul>
            {ranges.map((range) => (
              <li key={`${range.start}-${range.end}`}>{t("pdfPageRange", { start: range.start, end: range.end })}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {nextRange ? <p className={styles.note}>{t("nextRange", { start: nextRange.start, end: nextRange.end })}</p> : null}
      {ranges.length > 0 && !nextRange ? <p className={styles.note}>{t("noNextRange")}</p> : null}
      <div className={styles.grid}>
        <div>
          <label className={team.filterLabel} htmlFor="tutor-range-start">{t("rangeStart")}</label>
          <input id="tutor-range-start" className={content.input} inputMode="numeric" value={start} onChange={(event) => setStart(event.target.value)} />
        </div>
        <div>
          <label className={team.filterLabel} htmlFor="tutor-range-end">{t("rangeEnd")}</label>
          <input id="tutor-range-end" className={content.input} inputMode="numeric" value={end} onChange={(event) => setEnd(event.target.value)} />
        </div>
      </div>
      {code ? <p className={cn(team.status, team.statusError)} role="alert">{t(errorKey(code))}</p> : null}
      <div className={styles.actions}>
        <Button type="submit" variant="brand" pending={pending} pendingLabel={t("extracting")} disabled={extractingAll}>{t("extractRange")}</Button>
        {canExtractAll ? (
          <Button
            type="button"
            variant="secondary"
            pending={extractingAll}
            pendingLabel={t("extracting")}
            disabled={pending}
            onClick={() => void runExtractAll()}
          >
            {t("bulkImport.extractRemaining")}
          </Button>
        ) : null}
      </div>
      {extractingAll ? (
        <p className={styles.note}>
          {t("bulkImport.extractMustStayOpen")}{" "}
          <Link href={`${adminRoutes.tutorSources}/import`}>{t("bulkImport.nav")}</Link>
        </p>
      ) : null}
      {canDelete && ranges.length === 0 ? (
        <Button type="button" variant="secondary" onClick={() => { setDeleteError(null); setDeleteOpen(true); }}>{t("deleteUnused")}</Button>
      ) : null}
      <ConfirmDialog
        open={deleteOpen}
        title={t("deleteUnusedTitle")}
        description={t("deleteUnusedBody", { name: filename })}
        cancelLabel={t("cancel")}
        confirmLabel={t("deleteUnused")}
        pendingLabel={t("deleting")}
        tone="danger"
        pending={pending}
        error={deleteError}
        onCancel={() => { if (!pending) setDeleteOpen(false); }}
        onConfirm={() => void removeFile()}
      />
    </form>
  );

  async function removeFile() {
    if (pending || ranges.length > 0) return;
    setPending(true);
    setDeleteError(null);
    const result = await deleteUnusedTutorCurriculumFileAction(fileId);
    setPending(false);
    if (result.status === "error") {
      setDeleteError(result.code === "held" ? t("errors.held") : result.code === "protected" ? t("deleteUnusedProtected", { name: filename }) : result.code === "busy" ? t("errors.busy") : t("errors.generic"));
      return;
    }
    setDeleteOpen(false);
    router.push(adminRoutes.tutorSources);
  }
}
