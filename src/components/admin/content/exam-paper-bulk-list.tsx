"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { bulkSetExamPaperStatusAction } from "@/lib/content/exam-paper-actions";
import type { QuestionState } from "@/lib/content/question-rules";
import { cn } from "@/utils/cn";
import { ConfirmDialog } from "./exam-paper-ui";
import { ExamPaperListActions } from "./exam-paper-list-actions";
import styles from "./exam-paper.module.css";

export type BulkPaperRow = {
  id: string;
  name: string;
  status: QuestionState;
  href: string;
  meta: string;
  canDelete: boolean;
  filterQuery: string;
};

export function ExamPaperBulkList({
  rows,
  canChangeStatus,
}: {
  rows: BulkPaperRow[];
  canChangeStatus: boolean;
}) {
  const t = useTranslations("admin.examPapers");
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<Awaited<ReturnType<typeof bulkSetExamPaperStatusAction>> | null>(null);
  const [pending, startTransition] = useTransition();
  const archived = rows.length > 0 && rows.every((row) => row.status === "archived");

  useEffect(() => {
    setSelected(new Set());
    setResult(null);
    setSelecting(false);
    setConfirming(false);
  }, [pathname, search]);

  const chosen = useMemo(() => rows.filter((row) => selected.has(row.id)), [rows, selected]);
  const allSelected = rows.length > 0 && rows.every((row) => selected.has(row.id));

  const toggle = (id: string) =>
    setSelected((old) => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <>
      {canChangeStatus ? (
        <div className={styles.bulkBar} data-testid="exam-paper-bulk-bar">
          {!selecting ? (
            <button
              type="button"
              className={styles.bulkLink}
              onClick={() => {
                setSelecting(true);
                setResult(null);
              }}
            >
              {t("selectPapers")}
            </button>
          ) : (
            <>
              <label className={styles.bulkCheck}>
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={(event) =>
                    setSelected(event.target.checked ? new Set(rows.map((row) => row.id)) : new Set())
                  }
                />{" "}
                {t("selectAllPage")}
              </label>
              <span className={styles.bulkCount} aria-live="polite">
                {t("selectedCount", { count: selected.size })}
              </span>
              <button
                type="button"
                className={styles.bulkLink}
                disabled={!selected.size}
                onClick={() => setSelected(new Set())}
              >
                {t("clearSelection")}
              </button>
              <button
                type="button"
                className={styles.bulkLink}
                onClick={() => {
                  setSelecting(false);
                  setSelected(new Set());
                  setConfirming(false);
                }}
              >
                {t("doneSelecting")}
              </button>
              <button
                type="button"
                className={styles.bulkButton}
                disabled={!selected.size}
                onClick={() => {
                  setResult(null);
                  setConfirming(true);
                }}
              >
                {t(archived ? "restoreSelected" : "archiveSelected")}
              </button>
            </>
          )}
        </div>
      ) : null}

      {result?.ok ? (
        <div className={styles.bulkResults} role="status">
          <p>
            {t("bulkResult", {
              ok: result.results.filter((row) => row.outcome === "ok").length,
              skipped: result.results.filter((row) => row.outcome === "skipped").length,
              failed: result.results.filter((row) => row.outcome === "failed").length,
            })}
          </p>
          {result.results
            .filter((row) => row.outcome === "failed")
            .map((row) => (
              <p key={row.id}>
                {row.title}: {row.error}
              </p>
            ))}
        </div>
      ) : null}

      <div className={styles.list}>
        {rows.map((row) => (
          <article
            key={row.id}
            className={cn(styles.paper, selecting && styles.paperSelecting)}
            data-testid="exam-paper-list-row"
            data-status={row.status}
            data-selecting={selecting || undefined}
          >
            {selecting ? (
              <label className={styles.paperCheckbox}>
                <input
                  type="checkbox"
                  aria-label={t("selectPaper", { title: row.name })}
                  checked={selected.has(row.id)}
                  onChange={() => toggle(row.id)}
                />
              </label>
            ) : null}
            <div className={styles.paperMain}>
              <Link className={styles.paperTitle} href={row.href}>
                {row.name}
              </Link>
              <p className={styles.meta}>{row.meta}</p>
            </div>
            <div className={styles.paperTrailing}>
              <span className={styles.chip} data-status={row.status}>
                {t(`statuses.${row.status}`)}
              </span>
              <div className={styles.paperActions}>
                <Button href={row.href} variant="secondary">
                  {t("view")}
                </Button>
                <ExamPaperListActions
                  paperId={row.id}
                  status={row.status}
                  href={row.href}
                  canEdit={canChangeStatus}
                  canDelete={row.canDelete}
                  filterQuery={row.filterQuery}
                />
              </div>
            </div>
          </article>
        ))}
      </div>

      <ConfirmDialog
        open={confirming}
        title={t(archived ? "bulkRestoreTitle" : "bulkArchiveTitle")}
        description={t(archived ? "bulkRestoreBody" : "bulkArchiveBody")}
        cancelLabel={t("cancel")}
        confirmLabel={t(archived ? "bulkRestoreConfirm" : "bulkArchiveConfirm")}
        pendingLabel={t("saving")}
        pending={pending}
        error={result && !result.ok ? t(`statusErrors.${result.error}`) : null}
        onCancel={() => setConfirming(false)}
        testId={archived ? "exam-paper-bulk-restore-dialog" : "exam-paper-bulk-archive-dialog"}
        onConfirm={() =>
          startTransition(async () => {
            const value = await bulkSetExamPaperStatusAction({
              paperIds: chosen.map((row) => row.id),
              status: archived ? "draft" : "archived",
              titles: Object.fromEntries(chosen.map((row) => [row.id, row.name])),
              fromStatuses: Object.fromEntries(chosen.map((row) => [row.id, row.status])),
            });
            setResult(value);
            if (value.ok) {
              setSelected(new Set());
              setConfirming(false);
              setSelecting(false);
            }
          })
        }
      >
        <ul className={styles.bulkConfirmList}>
          {chosen.map((row) => (
            <li key={row.id}>
              <strong>{row.name}</strong>
              <span> — {t(`statuses.${row.status}`)}</span>
            </li>
          ))}
        </ul>
      </ConfirmDialog>
    </>
  );
}
