"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { bulkPublishExamPapersAction, bulkSetExamPaperStatusAction } from "@/lib/content/exam-paper-actions";
import {
  applyPaperTheoryGuideRepairsAction,
  reviewPaperTheoryGuideRepairsAction,
} from "@/lib/content/paper-answers-actions";
import type { TheoryGuideRepairProposal } from "@/lib/content/theory-guide-repair";
import type { QuestionState } from "@/lib/content/question-rules";
import { cn } from "@/utils/cn";
import { ActionMenu, ConfirmDialog } from "./exam-paper-ui";
import { ExamPaperListActions } from "./exam-paper-list-actions";
import styles from "./exam-paper.module.css";

export type BulkPaperRow = {
  id: string;
  name: string;
  subjectName: string;
  year: number | null;
  paperType: string | null;
  typeLabel: string | null;
  questionCount: number;
  status: QuestionState;
  href: string;
  canDelete: boolean;
  filterQuery: string;
};

export function ExamPaperBulkList({
  rows,
  total,
  canChangeStatus,
}: {
  rows: BulkPaperRow[];
  total: number;
  canChangeStatus: boolean;
}) {
  const t = useTranslations("admin.examPapers");
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmMode, setConfirmMode] = useState<null | "archiveOrRestore" | "publish">(null);
  const [result, setResult] = useState<Awaited<ReturnType<typeof bulkSetExamPaperStatusAction>> | null>(null);
  const [publishResult, setPublishResult] = useState<Awaited<ReturnType<typeof bulkPublishExamPapersAction>> | null>(null);
  const [repairProposals, setRepairProposals] = useState<TheoryGuideRepairProposal[] | null>(null);
  const [repairSummary, setRepairSummary] = useState<string | null>(null);
  const [replaceApprovedIds, setReplaceApprovedIds] = useState<Set<string>>(() => new Set());
  const [pending, startTransition] = useTransition();
  const archived = rows.length > 0 && rows.every((row) => row.status === "archived");

  useEffect(() => {
    setSelected(new Set());
    setResult(null);
    setPublishResult(null);
    setSelecting(false);
    setConfirmMode(null);
  }, [pathname, search]);

  const chosen = useMemo(() => rows.filter((row) => selected.has(row.id)), [rows, selected]);
  const chosenDrafts = useMemo(() => chosen.filter((row) => row.status === "draft"), [chosen]);
  const allSelected = rows.length > 0 && rows.every((row) => selected.has(row.id));

  const toggle = (id: string) =>
    setSelected((old) => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const runRepair = () => {
    setRepairSummary(null);
    setRepairProposals(null);
    startTransition(async () => {
      const res = await reviewPaperTheoryGuideRepairsAction(Array.from(selected));
      if ("error" in res) {
        setRepairSummary(t("bulkRepairLoadFailed"));
        return;
      }
      setRepairProposals(res.proposals);
      if (res.proposals.length === 0) {
        setRepairSummary(t("bulkRepairNone"));
      }
    });
  };

  const hasSelection = selected.size > 0;
  const bulkActionItems = [
    ...(!archived
      ? [
          {
            key: "publish",
            label: t("publishSelectedCount", { count: chosenDrafts.length }),
            disabled: !chosenDrafts.length,
            onSelect: () => {
              setResult(null);
              setPublishResult(null);
              setConfirmMode("publish" as const);
            },
          },
          {
            key: "repair",
            label: t("bulkRepairSelected", { count: selected.size }),
            disabled: !hasSelection || pending,
            onSelect: runRepair,
          },
        ]
      : []),
    {
      key: "archive",
      label: t(archived ? "restoreSelected" : "archiveSelected"),
      disabled: !hasSelection,
      onSelect: () => {
        setResult(null);
        setPublishResult(null);
        setConfirmMode("archiveOrRestore" as const);
      },
    },
  ];

  return (
    <div className={styles.resultsRegion} data-testid="exam-paper-results">
      <div className={styles.listToolbar} data-testid="exam-paper-bulk-bar">
        {!selecting ? (
          <>
            <p className={styles.resultCount} aria-live="polite">
              {t("resultCount", { count: total })}
            </p>
            {canChangeStatus ? (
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
            ) : null}
          </>
        ) : (
          <>
            <div className={styles.listToolbarLeft}>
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
              {hasSelection ? (
                <button type="button" className={styles.bulkLink} onClick={() => setSelected(new Set())}>
                  {t("clearSelection")}
                </button>
              ) : null}
            </div>
            <div className={styles.listToolbarRight}>
              {hasSelection ? (
                <>
                  <div className={styles.bulkActionsInline}>
                    {!archived ? (
                      <button
                        type="button"
                        className={cn(styles.btn, styles.btnPrimary)}
                        disabled={!chosenDrafts.length}
                        data-testid="exam-paper-bulk-publish-btn"
                        onClick={() => {
                          setResult(null);
                          setPublishResult(null);
                          setConfirmMode("publish");
                        }}
                      >
                        {t("publishSelectedCount", { count: chosenDrafts.length })}
                      </button>
                    ) : null}
                    {!archived ? (
                      <button
                        type="button"
                        className={styles.bulkButton}
                        disabled={pending}
                        data-testid="exam-paper-bulk-repair-btn"
                        onClick={runRepair}
                      >
                        {t("bulkRepairSelected", { count: selected.size })}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className={styles.bulkButton}
                      onClick={() => {
                        setResult(null);
                        setPublishResult(null);
                        setConfirmMode("archiveOrRestore");
                      }}
                    >
                      {t(archived ? "restoreSelected" : "archiveSelected")}
                    </button>
                  </div>
                  <div className={styles.bulkActionsMenu}>
                    <ActionMenu
                      label={t("actions")}
                      trigger={<>{t("actions")}</>}
                      items={bulkActionItems}
                    />
                  </div>
                </>
              ) : null}
              <button
                type="button"
                className={styles.bulkLink}
                onClick={() => {
                  setSelecting(false);
                  setSelected(new Set());
                  setConfirmMode(null);
                }}
              >
                {t("doneSelecting")}
              </button>
            </div>
          </>
        )}
      </div>

      {repairSummary ? (
        <div className={styles.bulkResults} role="status" data-testid="exam-paper-bulk-repair-summary">
          <p>{repairSummary}</p>
        </div>
      ) : null}

      {repairProposals && repairProposals.length > 0 ? (
        <div className={styles.bulkResults} data-testid="exam-paper-bulk-repair-panel">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
            <p>
              <strong>Proposed theory guide repairs ({repairProposals.length})</strong> — Clear matches:{" "}
              {repairProposals.filter((p) => p.status === "clear_match").length} · Exceptions:{" "}
              {repairProposals.filter((p) => p.status === "exception").length}
            </p>
            <button
              type="button"
              className={cn(styles.btn, styles.btnPrimary)}
              disabled={pending || !repairProposals.some((p) => p.status === "clear_match")}
              onClick={() => {
                const paperIds = Array.from(new Set(repairProposals.map((p) => p.paperId)));
                const clearIds = repairProposals
                  .filter((p) => p.status === "clear_match")
                  .map((p) => p.questionId);
                startTransition(async () => {
                  const res = await applyPaperTheoryGuideRepairsAction({
                    paperIds,
                    questionIds: clearIds,
                    allowReplaceApprovedIds: Array.from(replaceApprovedIds),
                  });
                  if ("error" in res) {
                    setRepairSummary("Could not apply repairs.");
                    return;
                  }
                  const failureLines =
                    res.failures?.length > 0
                      ? res.failures
                          .map(
                            (f) =>
                              `${f.questionLabel}${f.affectedPart ? ` (${f.affectedPart})` : ""}: ${f.message} — ${f.nextAction}`,
                          )
                          .join(" | ")
                      : "";
                  setRepairSummary(
                    `Repaired ${res.repaired}, preserved ${res.skippedApproved} approved, skipped ${res.skippedExceptions} exceptions${
                      res.failed
                        ? `, failed ${res.failed}${failureLines ? ` — ${failureLines}` : ""}`
                        : ""
                    }.`,
                  );
                  if (!res.failed) {
                    setRepairProposals(null);
                  } else {
                    setRepairProposals((prev) =>
                      (prev ?? []).filter(
                        (p) => res.failures.some((f) => f.questionId === p.questionId) || p.status === "exception",
                      ),
                    );
                  }
                  router.refresh();
                });
              }}
            >
              Apply clear matches ({repairProposals.filter((p) => p.status === "clear_match").length})
            </button>
          </div>
          <ul className={styles.bulkConfirmList}>
            {repairProposals.map((prop) => (
              <li key={prop.questionId}>
                <strong>
                  {prop.paperTitle} · {prop.questionLabel} ({prop.status === "clear_match" ? "Clear match" : "Exception"})
                </strong>
                : {prop.summary}
                <div className={styles.meta}>Source: &ldquo;{prop.sourceExcerpt}&rdquo;</div>
                {prop.incompletePartKeys?.length ? (
                  <div className={styles.meta}>
                    Needs evidence: {prop.incompletePartKeys.map((k) => `(${k.split(".").join(")(")})`).join(", ")}
                  </div>
                ) : null}
                {prop.isApproved && prop.status === "clear_match" ? (
                  <label style={{ display: "inline-flex", gap: "0.4rem", alignItems: "center" }}>
                    <input
                      type="checkbox"
                      checked={replaceApprovedIds.has(prop.questionId)}
                      onChange={() => {
                        setReplaceApprovedIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(prop.questionId)) next.delete(prop.questionId);
                          else next.add(prop.questionId);
                          return next;
                        });
                      }}
                    />
                    Replace approved guide
                  </label>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {publishResult?.ok ? (
        <div className={styles.bulkResults} role="status" data-testid="exam-paper-bulk-publish-results">
          <p>
            {t("bulkPublishSummary", {
              published: publishResult.results.filter((row) => row.outcome === "published").length,
              alreadyPublished: publishResult.results.filter((row) => row.outcome === "already_published").length,
              blocked: publishResult.results.filter((row) => row.outcome === "blocked").length,
              skippedArchived: publishResult.results.filter((row) => row.outcome === "skipped_archived").length,
            })}
          </p>
          {publishResult.results
            .filter((row) => row.outcome === "blocked")
            .map((row) => (
              <div key={row.id} data-testid="bulk-publish-blocked-row">
                <p>
                  <strong>{row.title}</strong>
                  {!row.blockers?.length ? `: ${row.detail ?? t("statusErrors.notPublishable")}` : null}
                </p>
                {row.blockers?.length ? (
                  <ul className={styles.bulkConfirmList}>
                    {row.blockers.map((blocker, idx) => (
                      <li key={`${row.id}-${idx}`}>
                        <span>{blocker.reason}</span>
                        {blocker.href ? (
                          <>
                            {" "}
                            <Link href={blocker.href}>
                              {blocker.questionLabel ? `Fix ${blocker.questionLabel}` : t("viewEdit")}
                            </Link>
                          </>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ))}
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

      <div className={cn(styles.table, selecting && styles.tableSelecting)} role="table" aria-label={t("title")}>
        <div className={styles.tableHead} role="row">
          {selecting ? <span className={styles.tableCheck} role="columnheader" /> : null}
          <span role="columnheader">{t("fields.subject")}</span>
          <span role="columnheader">{t("fields.year")}</span>
          <span role="columnheader">{t("fields.paperType")}</span>
          <span role="columnheader">{t("questionsInPaper")}</span>
          <span role="columnheader">{t("status")}</span>
          <span role="columnheader">{t("actions")}</span>
        </div>
        {rows.map((row) => (
          <article
            key={row.id}
            className={cn(styles.tableRow, selecting && styles.tableRowSelecting)}
            data-testid="exam-paper-list-row"
            data-status={row.status}
            data-selecting={selecting || undefined}
            role="row"
          >
            {selecting ? (
              <label className={styles.paperCheckbox} role="cell">
                <input
                  type="checkbox"
                  aria-label={t("selectPaper", { title: row.name })}
                  checked={selected.has(row.id)}
                  onChange={() => toggle(row.id)}
                />
              </label>
            ) : null}
            <div className={styles.tableSubject} role="cell">
              <Link className={styles.paperTitle} href={row.href}>
                {row.subjectName}
              </Link>
              <p className={styles.tableMobileMeta}>
                {row.year != null ? <span>{row.year}</span> : null}
                {row.typeLabel ? (
                  <span className={styles.typeBadge} data-type={row.paperType ?? undefined}>
                    {row.typeLabel}
                  </span>
                ) : null}
                <span>{t("questionCount", { count: row.questionCount })}</span>
              </p>
            </div>
            <span className={styles.tableYear} role="cell">
              {row.year ?? "—"}
            </span>
            <span className={styles.tableFormat} role="cell">
              {row.typeLabel ? (
                <span className={styles.typeBadge} data-type={row.paperType ?? undefined}>
                  {row.typeLabel}
                </span>
              ) : (
                "—"
              )}
            </span>
            <span className={styles.tableQuestions} role="cell">
              {row.questionCount}
            </span>
            <span className={styles.tableStatus} role="cell">
              <span className={styles.chip} data-status={row.status}>
                {t(`statuses.${row.status}`)}
              </span>
            </span>
            <div className={styles.paperActions} role="cell">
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
          </article>
        ))}
      </div>

      <ConfirmDialog
        open={confirmMode === "archiveOrRestore"}
        title={t(archived ? "bulkRestoreTitle" : "bulkArchiveTitle")}
        description={t(archived ? "bulkRestoreBody" : "bulkArchiveBody")}
        cancelLabel={t("cancel")}
        confirmLabel={t(archived ? "bulkRestoreConfirm" : "bulkArchiveConfirm")}
        pendingLabel={t("saving")}
        pending={pending}
        error={result && !result.ok ? t(`statusErrors.${result.error}`) : null}
        onCancel={() => setConfirmMode(null)}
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
              setConfirmMode(null);
              setSelecting(false);
              router.refresh();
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

      <ConfirmDialog
        open={confirmMode === "publish"}
        title={t("bulkPublishTitle", { count: chosenDrafts.length })}
        description={t("bulkPublishBody")}
        cancelLabel={t("cancel")}
        confirmLabel={t("bulkPublishConfirm", { count: chosenDrafts.length })}
        pendingLabel={t("saving")}
        pending={pending}
        error={publishResult && !publishResult.ok ? t(`statusErrors.${publishResult.error}`) : null}
        onCancel={() => setConfirmMode(null)}
        testId="exam-paper-bulk-publish-dialog"
        onConfirm={() =>
          startTransition(async () => {
            const value = await bulkPublishExamPapersAction({
              paperIds: chosen.map((row) => row.id),
              titles: Object.fromEntries(chosen.map((row) => [row.id, row.name])),
              fromStatuses: Object.fromEntries(chosen.map((row) => [row.id, row.status])),
            });
            setPublishResult(value);
            if (value.ok) {
              setSelected(new Set());
              setConfirmMode(null);
              setSelecting(false);
              router.refresh();
            }
          })
        }
      >
        <ul className={styles.bulkConfirmList} data-testid="bulk-publish-confirm-list">
          {chosen.map((row) => (
            <li key={row.id}>
              <strong>{row.name}</strong>
              <span> — {t(`statuses.${row.status}`)}</span>
            </li>
          ))}
        </ul>
      </ConfirmDialog>
    </div>
  );
}
