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
import {
  curriculumExtractionBatches,
  curriculumExtractionComplete,
  curriculumRangeChoice,
  curriculumRangeProblem,
  curriculumScopeProblem,
  type TutorCurriculumSpan,
} from "@/lib/tutor/knowledge/curriculum-range.ts";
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
  const extractedComplete = useMemo(
    () => curriculumExtractionComplete(pageCount, ranges),
    [pageCount, ranges],
  );
  const nextRange = useMemo(
    () => (extractedComplete ? null : (suggestion ?? curriculumRangeChoice(pageCount, ranges, null))),
    [extractedComplete, pageCount, ranges, suggestion],
  );
  const [start, setStart] = useState(suggestion ? String(suggestion.start) : "1");
  const [end, setEnd] = useState(suggestion ? String(suggestion.end) : String(Math.min(pageCount, pageCount)));
  const [pending, setPending] = useState(false);
  const [extractingAll, setExtractingAll] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const canExtractEntire = useMemo(() => {
    if (extractedComplete || pageCount > TUTOR_MAX_CURRICULUM_PAGES) return false;
    return curriculumExtractionBatches(pageCount, ranges).length > 0;
  }, [extractedComplete, pageCount, ranges]);

  const reviewHref = useMemo(() => {
    const withSource = [...ranges]
      .filter((range) => typeof range.sourceId === "string" && range.sourceId)
      .sort((a, b) => a.start - b.start)[0];
    if (withSource?.sourceId) return `${adminRoutes.tutorSources}/${withSource.sourceId}`;
    const first = [...ranges].sort((a, b) => a.start - b.start)[0];
    if (sourceId) return `${adminRoutes.tutorSources}/${sourceId}`;
    if (first) return `${adminRoutes.tutorSources}?q=${encodeURIComponent(filename)}`;
    return adminRoutes.tutorSources;
  }, [filename, ranges, sourceId]);

  async function runBatches(scope: TutorCurriculumSpan | null) {
    let localRanges = [...ranges];
    const batches = curriculumExtractionBatches(pageCount, localRanges, scope);
    if (batches.length < 1) return { ok: true as const, lastOriginalId: null as string | null };
    setProgress({ done: 0, total: batches.length });
    let lastOriginalId: string | null = null;
    for (let index = 0; index < batches.length; index += 1) {
      const range = batches[index]!;
      const result = extract
        ? await extract(range.start, range.end)
        : await extractTutorCurriculumRangeAction(fileId, range.start, range.end, sourceId);
      if (result?.status !== "ok") {
        return { ok: false as const, code: result?.code ?? "generic", lastOriginalId };
      }
      lastOriginalId = result.originalId;
      localRanges = [...localRanges, { start: range.start, end: range.end }];
      setProgress({ done: index + 1, total: batches.length });
    }
    return { ok: true as const, lastOriginalId };
  }

  async function runExtract() {
    if (pending || extractingAll || extractedComplete) return;
    const pageStart = Number(start);
    const pageEnd = Number(end);
    const scopeIssue = curriculumScopeProblem(pageCount, pageStart, pageEnd);
    if (scopeIssue) {
      setCode(scopeIssue);
      return;
    }
    // Single-batch validation when the request fits one import; otherwise auto-batch.
    const wide = pageEnd - pageStart + 1 > 40;
    if (!wide) {
      const problem = curriculumRangeProblem(pageCount, ranges, pageStart, pageEnd);
      if (problem) {
        setCode(problem);
        return;
      }
    } else if (ranges.some((range) => pageStart <= range.end && pageEnd >= range.start)) {
      // Allow overlapping wide scopes; batches skip already-covered pages.
    }
    setPending(true);
    setCode(null);
    if (!wide) {
      const result = extract
        ? await extract(pageStart, pageEnd)
        : await extractTutorCurriculumRangeAction(fileId, pageStart, pageEnd, sourceId);
      setPending(false);
      if (result?.status !== "ok") {
        setCode(result?.code ?? "generic");
        return;
      }
      router.push(hrefFor ? hrefFor(result.originalId) : `${adminRoutes.tutorSources}/original/${result.originalId}`);
      return;
    }
    setExtractingAll(true);
    const finished = await runBatches({ start: pageStart, end: pageEnd });
    setExtractingAll(false);
    setPending(false);
    setProgress(null);
    if (!finished.ok) {
      setCode(finished.code);
      return;
    }
    if (finished.lastOriginalId) {
      router.push(hrefFor ? hrefFor(finished.lastOriginalId) : `${adminRoutes.tutorSources}/original/${finished.lastOriginalId}`);
    } else {
      router.refresh();
    }
  }

  async function runExtractEntire() {
    if (pending || extractingAll || !canExtractEntire) return;
    setExtractingAll(true);
    setPending(true);
    setCode(null);
    const finished = await runBatches(null);
    setExtractingAll(false);
    setPending(false);
    setProgress(null);
    if (!finished.ok) {
      setCode(finished.code);
      return;
    }
    if (finished.lastOriginalId) {
      router.push(hrefFor ? hrefFor(finished.lastOriginalId) : `${adminRoutes.tutorSources}/original/${finished.lastOriginalId}`);
    } else {
      router.refresh();
    }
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
      {extractedComplete ? (
        <>
          <p className={styles.note} role="status">{t("allPagesExtracted", { count: pageCount })}</p>
          <div className={styles.actions}>
            <Button type="button" variant="brand" href={reviewHref}>{t("reviewDocument")}</Button>
          </div>
        </>
      ) : (
        <>
          {nextRange ? <p className={styles.note}>{t("nextRange", { start: nextRange.start, end: nextRange.end })}</p> : null}
          <div className={styles.grid}>
            <div>
              <label className={team.filterLabel} htmlFor="tutor-range-start">{t("rangeStart")}</label>
              <input id="tutor-range-start" className={content.input} inputMode="numeric" value={start} onChange={(event) => { setStart(event.target.value); setCode(null); }} />
            </div>
            <div>
              <label className={team.filterLabel} htmlFor="tutor-range-end">{t("rangeEnd")}</label>
              <input id="tutor-range-end" className={content.input} inputMode="numeric" value={end} onChange={(event) => { setEnd(event.target.value); setCode(null); }} />
            </div>
          </div>
          {code ? <p className={cn(team.status, team.statusError)} role="alert">{t(errorKey(code))}</p> : null}
          {progress ? (
            <p className={styles.note} role="status">
              {t("extractProgress", { done: progress.done, total: progress.total })}
            </p>
          ) : null}
          <div className={styles.actions}>
            <Button type="submit" variant="brand" pending={pending && !extractingAll} pendingLabel={t("extracting")} disabled={extractingAll}>{t("extractRange")}</Button>
            {canExtractEntire ? (
              <Button
                type="button"
                variant="secondary"
                pending={extractingAll}
                pendingLabel={t("extracting")}
                disabled={pending && !extractingAll}
                onClick={() => void runExtractEntire()}
              >
                {t("extractEntireDocument")}
              </Button>
            ) : null}
          </div>
          {extractingAll ? (
            <p className={styles.note}>
              {t("bulkImport.extractMustStayOpen")}{" "}
              <Link href={`${adminRoutes.tutorSources}/import`}>{t("bulkImport.nav")}</Link>
            </p>
          ) : (
            <p className={styles.note}>{t("extractEntireHelp")}</p>
          )}
        </>
      )}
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
