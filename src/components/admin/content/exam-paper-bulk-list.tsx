"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { adminRoutes } from "@/lib/constants/routes";
import {
  bulkPublishExamPapersAction,
  bulkSetExamPaperStatusAction,
  setExamPaperSessionsAction,
  setExamPaperSourceAction,
  type SetExamPaperSessionsResult,
  type SetExamPaperSourceResult,
} from "@/lib/content/exam-paper-actions";
import { PAPER_SOURCE_CLASSIFICATIONS, type PaperSourceClassification } from "@/lib/content/paper-source";
import { EXAM_PAPER_SESSIONS, type ExamPaperSession } from "@/lib/content/exam-paper-rules";
import {
  applyPaperTheoryGuideRepairsAction,
  reviewPaperTheoryGuideRepairsAction,
} from "@/lib/content/paper-answers-actions";
import type { TheoryGuideRepairProposal } from "@/lib/content/theory-guide-repair";
import type { DraftResetConfirmResult } from "@/lib/import/import-batch-actions";
import type { QuestionState } from "@/lib/content/question-rules";
import { cn } from "@/utils/cn";
import { ChevronDown, ChevronUp } from "lucide-react";
import { ActionMenu, ConfirmDialog } from "./exam-paper-ui";
import { ExamPaperListActions } from "./exam-paper-list-actions";
import { ExamGroupAddMissing } from "./exam-group-add-missing";
import { ExamGroupManage } from "./exam-group-manage";
import styles from "./exam-paper.module.css";

export type BulkPaperRow = {
  id: string;
  name: string;
  subjectName: string;
  year: number | null;
  paperType: string | null;
  typeLabel: string | null;
  /** Stored session; null is a legacy paper whose session is not confirmed. */
  session: ExamPaperSession | null;
  /** Translated session label, including the "not set" wording for legacy papers. */
  sessionLabel: string | null;
  questionCount: number;
  status: QuestionState;
  href: string;
  canDelete: boolean;
  filterQuery: string;
  title?: string | null;
  countryCode?: string | null;
  examBody?: string | null;
  examination?: string | null;
  sourceClassification?: string | null;
  candidateCategory?: string | null;
  examVersion?: string | null;
  structureProfile?: string | null;
  structureLabel?: string | null;
  structureComponents?: string[] | null;
  paperNumber?: string | null;
  durationMinutes?: number | null;
};

export function ExamPaperBulkList({
  rows,
  total,
  canChangeStatus,
  selecting: selectingProp,
  onSelectingChange,
  groups = [],
  groupTotal = 0,
}: {
  rows: BulkPaperRow[];
  total: number;
  canChangeStatus: boolean;
  selecting?: boolean;
  onSelectingChange?: (next: boolean) => void;
  groups?: Array<{ key: string; paperIds: string[]; subjectName: string; year: number | null; session: string | null; countryCode?: string | null; structureConfirmed: boolean; expectedCount: number | null; confirmedGroupId: string | null; availableCount?: number; publishedCount?: number; draftCount?: number; expectedComponents?: string[]; linkedComponents?: string[] }>;
  groupTotal?: number;
}) {
  const t = useTranslations("admin.examPapers");
  const draftResetT = useTranslations("admin.import.draftReset");
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const [internalSelecting, setInternalSelecting] = useState(false);
  const selecting = selectingProp ?? internalSelecting;
  const setSelecting = onSelectingChange ?? setInternalSelecting;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() => new Set());
  const [deleteFlash, setDeleteFlash] = useState<DraftResetConfirmResult["counts"] | null>(null);
  const [confirmMode, setConfirmMode] = useState<null | "archiveOrRestore" | "publish" | "session" | "source">(null);
  const [sourceChoice, setSourceChoice] = useState<PaperSourceClassification | "">("");
  const [sourceResult, setSourceResult] = useState<SetExamPaperSourceResult | null>(null);
  const [sessionChoice, setSessionChoice] = useState<ExamPaperSession | "">("");
  const [sessionPublishedAck, setSessionPublishedAck] = useState(false);
  const [sessionResult, setSessionResult] = useState<SetExamPaperSessionsResult | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<Awaited<ReturnType<typeof bulkSetExamPaperStatusAction>> | null>(null);
  const [publishResult, setPublishResult] = useState<Awaited<ReturnType<typeof bulkPublishExamPapersAction>> | null>(null);
  const [repairProposals, setRepairProposals] = useState<TheoryGuideRepairProposal[] | null>(null);
  const [repairSummary, setRepairSummary] = useState<string | null>(null);
  const [replaceApprovedIds, setReplaceApprovedIds] = useState<Set<string>>(() => new Set());
  const [pending, startTransition] = useTransition();
  const visibleRows = useMemo(() => rows.filter((row) => !hiddenIds.has(row.id)), [hiddenIds, rows]);
  const visibleTotal = Math.max(0, total - hiddenIds.size);
  const archived = visibleRows.length > 0 && visibleRows.every((row) => row.status === "archived");

  const location = `${pathname}?${search}`;
  const [shownLocation, setShownLocation] = useState(location);
  if (shownLocation !== location) {
    setShownLocation(location);
    setSelected(new Set());
    setResult(null);
    setPublishResult(null);
    setConfirmMode(null);
  }
  useEffect(() => {
    setSelecting(false);
  }, [location, setSelecting]);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem("eps.examPaperDeletedFlash");
      if (!raw) return;
      sessionStorage.removeItem("eps.examPaperDeletedFlash");
      const parsed = JSON.parse(raw) as DraftResetConfirmResult["counts"] & {
        deleteQuestions?: number;
        keepQuestions?: number;
      };
      if (parsed && typeof parsed.imports === "number") {
        queueMicrotask(() => setDeleteFlash({
          ...parsed,
          questionsToDelete: parsed.questionsToDelete ?? parsed.deleteQuestions ?? 0,
          questionsToKeep: parsed.questionsToKeep ?? parsed.keepQuestions ?? 0,
        }));
      }
    } catch {
      /* ignore */
    }
  }, []);

  const [wasSelecting, setWasSelecting] = useState(selecting);
  if (wasSelecting !== selecting) {
    setWasSelecting(selecting);
    if (!selecting) {
      setSelected(new Set());
      setConfirmMode(null);
    }
  }

  const chosen = useMemo(() => visibleRows.filter((row) => selected.has(row.id)), [visibleRows, selected]);
  const chosenDrafts = useMemo(() => chosen.filter((row) => row.status === "draft"), [chosen]);
  const allSelected = visibleRows.length > 0 && visibleRows.every((row) => selected.has(row.id));

  const onPaperDeleted = (paperId: string, deleted: DraftResetConfirmResult) => {
    setHiddenIds((prev) => new Set(prev).add(paperId));
    setSelected((prev) => {
      const next = new Set(prev);
      next.delete(paperId);
      return next;
    });
    setDeleteFlash(deleted.counts);
    router.refresh();
  };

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
  const chosenPublishedChange = chosen.some((row) => row.status === "published" && row.session !== sessionChoice);
  const openSessionDialog = () => {
    setSessionChoice("");
    setSessionPublishedAck(false);
    setSessionResult(null);
    setConfirmMode("session");
  };
  const openSourceDialog = () => {
    setSourceChoice("");
    setSourceResult(null);
    setConfirmMode("source");
  };
  const bulkActionItems = [
    ...(!archived
      ? [{ key: "session", label: t("setSessionSelected", { count: selected.size }), disabled: !hasSelection, onSelect: openSessionDialog }]
      : []),
    ...(!archived
      ? [{ key: "source", label: t("setSourceSelected", { count: selected.size }), disabled: !hasSelection, onSelect: openSourceDialog }]
      : []),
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
      {selecting ? (
        <div className={styles.listToolbar} data-testid="exam-paper-bulk-bar">
          <div className={styles.listToolbarLeft}>
            <label className={styles.bulkCheck}>
              <input
                type="checkbox"
                checked={allSelected}
                onChange={(event) =>
                  setSelected(event.target.checked ? new Set(visibleRows.map((row) => row.id)) : new Set())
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
                  {!archived ? (
                    <button
                      type="button"
                      className={styles.bulkButton}
                      data-testid="exam-paper-bulk-session-btn"
                      onClick={openSessionDialog}
                    >
                      {t("setSessionSelected", { count: selected.size })}
                    </button>
                  ) : null}
                  {!archived ? (
                    <button
                      type="button"
                      className={styles.bulkButton}
                      data-testid="exam-paper-bulk-source-btn"
                      onClick={openSourceDialog}
                    >
                      {t("setSourceSelected", { count: selected.size })}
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
                  <ActionMenu label={t("actions")} trigger={<>{t("actions")}</>} items={bulkActionItems} />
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
        </div>
      ) : null}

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

      {deleteFlash ? (
        <div className={styles.bulkResults} role="status" data-testid="exam-paper-deleted-toast">
          <p>
            <strong>{t("notices.deletedShort")}</strong>{" "}
            {draftResetT("resultSummary", {
              imports: deleteFlash.imports,
              uploads: deleteFlash.uploads,
              deleteQuestions: deleteFlash.questionsToDelete,
              keepQuestions: deleteFlash.questionsToKeep,
            })}
          </p>
          <p>
            <Link href={`${adminRoutes.questions}/import?upload=1`} className={styles.bulkLink}>
              {draftResetT("uploadReplacement")}
            </Link>
            {" · "}
            <button type="button" className={styles.bulkLink} onClick={() => setDeleteFlash(null)}>
              {t("cancel")}
            </button>
          </p>
        </div>
      ) : null}

      {groupTotal ? <p data-testid="exam-group-count">{t("groupCount", { count: groupTotal })}</p> : null}
      <div className={styles.paperList} role="list" aria-label={t("title")}>
        {(groups.length ? groups : [{ key: "flat", paperIds: visibleRows.map((row) => row.id), subjectName: "", year: null, session: null, structureConfirmed: false, expectedCount: null, confirmedGroupId: null }]).map((group) => {
          const groupRows = visibleRows.filter((row) => group.paperIds.includes(row.id));
          if (!groupRows.length) return null;
          const selectedInGroup = groupRows.filter((row) => selected.has(row.id)).length;
          const published = group.publishedCount ?? groupRows.filter((row) => row.status === "published").length;
          const draft = group.draftCount ?? groupRows.filter((row) => row.status === "draft").length;
          const available = group.availableCount ?? groupRows.length;
          const status = !group.structureConfirmed || group.expectedCount == null
            ? "unconfirmed"
            : published >= group.expectedCount && available >= group.expectedCount ? "complete" : "incomplete";
          const open = group.key === "flat" || expanded.has(group.key);
          const toggleGroup = () => setExpanded((current) => {
            const next = new Set(current);
            if (next.has(group.key)) next.delete(group.key);
            else next.add(group.key);
            return next;
          });
          return (
            <section key={group.key} className={styles.examGroup} data-testid="exam-group" data-expanded={open || undefined}>
              {group.key !== "flat" ? (
                <header
                  className={styles.examGroupHead}
                  onClick={(event) => {
                    if ((event.target as HTMLElement).closest("button, a, input, select, [data-group-action]")) return;
                    toggleGroup();
                  }}
                >
                  {selecting ? (
                    <input
                      type="checkbox"
                      aria-label={t("selectPaper", { title: [group.subjectName, group.year, group.session].filter(Boolean).join(" · ") })}
                      checked={selectedInGroup === groupRows.length}
                      ref={(input) => {
                        if (input) input.indeterminate = selectedInGroup > 0 && selectedInGroup < groupRows.length;
                      }}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        setSelected((current) => {
                          const next = new Set(current);
                          for (const row of groupRows) {
                            if (checked) next.add(row.id);
                            else next.delete(row.id);
                          }
                          return next;
                        });
                      }}
                    />
                  ) : null}
                  <div>
                    <h2>{[group.subjectName, group.year, group.session === "may_june" || group.session === "nov_dec" || group.session === "custom" ? t(`sessions.${group.session}`) : group.session, group.countryCode].filter(Boolean).join(" · ")}</h2>
                    <p>
                      {group.expectedCount == null
                        ? t("groupAvailable", { count: available })
                        : t("groupAvailableExpected", { available, expected: group.expectedCount })}
                      {" · "}
                      {t("groupPublishedDraft", { published, draft })}
                      {" · "}
                      {t(`groupStatus.${status}`)}
                    </p>
                  </div>
                  <button
                    type="button"
                    className={styles.examGroupToggle}
                    aria-expanded={open}
                    aria-label={open ? t("groupCollapse") : t("groupExpand")}
                    data-testid="exam-group-toggle"
                    onClick={toggleGroup}
                  >
                    {open ? <ChevronUp aria-hidden="true" size={18} /> : <ChevronDown aria-hidden="true" size={18} />}
                  </button>
                </header>
              ) : null}
              {open && group.confirmedGroupId && status === "incomplete" ? (
                <ExamGroupAddMissing
                  groupId={group.confirmedGroupId}
                  subjectName={group.subjectName}
                  expectedComponents={group.expectedComponents ?? []}
                  linkedComponents={group.linkedComponents ?? []}
                  candidates={visibleRows.filter((row) => !group.paperIds.includes(row.id) && row.year === group.year && row.session === group.session && row.subjectName === group.subjectName)}
                />
              ) : null}
              {open && group.confirmedGroupId ? (
                <ExamGroupManage
                  groupId={group.confirmedGroupId}
                  papers={groupRows.map((row) => ({ id: row.id, name: row.name, componentLabel: row.structureLabel }))}
                  canEdit={canChangeStatus}
                  canDelete={groupRows.length === group.availableCount && groupRows.every((row) => row.canDelete && row.status === "draft")}
                  candidates={visibleRows.filter((row) => !group.paperIds.includes(row.id) && row.year === group.year && row.session === group.session && row.subjectName === group.subjectName)}
                  expectedComponents={group.expectedComponents ?? []}
                  linkedComponents={group.linkedComponents ?? []}
                  subjectName={group.subjectName}
                />
              ) : null}
              {open ? groupRows.map((row) => (
          <article
            key={row.id}
            className={cn(styles.paper, styles.paperCompact, selecting && styles.paperSelecting)}
            data-testid="exam-paper-list-row"
            data-status={row.status}
            data-selecting={selecting || undefined}
            role="listitem"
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
                {row.structureLabel || row.title || row.name}
              </Link>
              <p className={styles.paperMeta}>
                {row.typeLabel ? (
                  <span className={styles.typeBadge} data-type={row.paperType ?? undefined}>
                    {row.typeLabel}
                  </span>
                ) : null}
                <span className={styles.chip} data-status={row.status}>
                  {t(`statuses.${row.status}`)}
                </span>
                <span>{t("questionCount", { count: row.questionCount })}</span>
                {row.durationMinutes ? <span>{t("timeMinutes", { count: row.durationMinutes })}</span> : <span>{t("previewDurationMissing")}</span>}
                {row.paperNumber ? <span>{t("associatePaperNumber", { number: row.paperNumber })}</span> : null}
              </p>
            </div>
            <div className={styles.paperTrailing}>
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
                  onPaperDeleted={onPaperDeleted}
                />
              </div>
            </div>
          </article>
              )) : null}
            </section>
          );
        })}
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
        open={confirmMode === "session"}
        title={t("sessionDialogTitle", { count: chosen.length })}
        description={t("sessionDialogBody")}
        cancelLabel={t("cancel")}
        confirmLabel={t("sessionDialogConfirm")}
        pendingLabel={t("saving")}
        pending={pending}
        confirmDisabled={!sessionChoice || (chosenPublishedChange && !sessionPublishedAck)}
        error={sessionResult && !sessionResult.ok ? t(`sessionErrors.${sessionResult.error}`) : null}
        onCancel={() => setConfirmMode(null)}
        testId="exam-paper-session-dialog"
        wide
        onConfirm={() =>
          startTransition(async () => {
            if (!sessionChoice) return;
            const value = await setExamPaperSessionsAction({
              paperIds: chosen.map((row) => row.id),
              session: sessionChoice,
              confirmPublished: sessionPublishedAck,
            });
            setSessionResult(value);
            if (value.ok) {
              setSelected(new Set());
              setConfirmMode(null);
              setSelecting(false);
              router.refresh();
            }
          })
        }
      >
        <fieldset className={styles.sessionChoices}>
          <legend className={styles.sessionLegend}>{t("fields.session")}</legend>
          {EXAM_PAPER_SESSIONS.map((value) => (
            <label key={value} className={styles.sessionChoice}>
              <input
                type="radio"
                name="bulk-session"
                value={value}
                checked={sessionChoice === value}
                onChange={() => setSessionChoice(value)}
                data-testid={`exam-paper-session-choice-${value}`}
              />
              <span>
                {t(`sessions.${value}`)}
                {value === "custom" ? <small>{t("sessionCustomHint")}</small> : null}
              </span>
            </label>
          ))}
        </fieldset>
        <ul className={styles.bulkConfirmList} data-testid="exam-paper-session-preview">
          {chosen.map((row) => (
            <li key={row.id}>
              <strong>{row.name}</strong>
              <span>
                {" — "}
                {row.sessionLabel ?? t("sessionMissing")} → {sessionChoice ? t(`sessions.${sessionChoice}`) : "…"}
                {row.status === "published" ? ` (${t("statuses.published")})` : null}
              </span>
            </li>
          ))}
        </ul>
        {chosenPublishedChange ? (
          <label className={styles.inlineCheck}>
            <input
              type="checkbox"
              checked={sessionPublishedAck}
              onChange={(event) => setSessionPublishedAck(event.target.checked)}
              data-testid="exam-paper-session-published-ack"
            />{" "}
            {t("sessionChangeConfirm")}
          </label>
        ) : null}
      </ConfirmDialog>

      {sessionResult?.ok ? (
        <div className={styles.bulkResults} role="status" data-testid="exam-paper-session-result">
          <p>{t("sessionResult", { updated: sessionResult.updated, unchanged: sessionResult.unchanged })}</p>
        </div>
      ) : null}

      <ConfirmDialog
        open={confirmMode === "source"}
        title={t("sourceDialogTitle", { count: chosen.length })}
        description={t("sourceDialogBody")}
        cancelLabel={t("cancel")}
        confirmLabel={t("sourceDialogConfirm")}
        pendingLabel={t("saving")}
        pending={pending}
        confirmDisabled={!sourceChoice}
        error={sourceResult && !sourceResult.ok ? t(`sourceErrors.${sourceResult.error}`) : null}
        onCancel={() => setConfirmMode(null)}
        testId="exam-paper-source-dialog"
        wide
        onConfirm={() =>
          startTransition(async () => {
            if (!sourceChoice) return;
            const value = await setExamPaperSourceAction({
              paperIds: chosen.map((row) => row.id),
              classification: sourceChoice,
            });
            setSourceResult(value);
            if (value.ok) {
              setSelected(new Set());
              setConfirmMode(null);
              setSelecting(false);
              router.refresh();
            }
          })
        }
      >
        <fieldset className={styles.sessionChoices}>
          <legend className={styles.sessionLegend}>{t("fields.source")}</legend>
          {PAPER_SOURCE_CLASSIFICATIONS.map((value) => (
            <label key={value} className={styles.sessionChoice}>
              <input
                type="radio"
                name="bulk-source"
                value={value}
                checked={sourceChoice === value}
                onChange={() => setSourceChoice(value)}
                data-testid={`exam-paper-source-choice-${value}`}
              />
              <span>
                {t(`sources.${value}`)}
                <small>{t(`sourceHints.${value}`)}</small>
              </span>
            </label>
          ))}
        </fieldset>
        <ul className={styles.bulkConfirmList}>
          {chosen.map((row) => (
            <li key={row.id}>
              <strong>{row.name}</strong>
              {row.status === "published" ? <span>{` (${t("statuses.published")})`}</span> : null}
            </li>
          ))}
        </ul>
      </ConfirmDialog>

      {sourceResult?.ok ? (
        <div className={styles.bulkResults} role="status" data-testid="exam-paper-source-result">
          <p>{t("sourceResult", { updated: sourceResult.updated, unchanged: sourceResult.unchanged })}</p>
        </div>
      ) : null}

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
