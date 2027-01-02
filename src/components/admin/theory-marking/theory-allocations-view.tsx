"use client";

import { Loader2, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import { RichInline } from "@/components/content/rich-content";
import { approveAllocationsAction, suggestAllocationsAction } from "@/lib/admin/theory-allocation-actions";
import { allocationDraft, type AllocationPaper, type AllocationPaperSummary, type AllocationQuestionState } from "@/lib/admin/theory-allocations";
import { submissionQuery } from "@/lib/admin/theory-submissions";
import { allocationProblem } from "@/lib/ai/theory-assessment/allocation-suggest";
import { cn } from "@/utils/cn";
import team from "@/components/admin/admin-team.module.css";
import directory from "@/components/admin/students/admin-students.module.css";
import styles from "@/components/admin/theory-marking/theory-marking.module.css";

type Drafts = Record<string, Record<string, string>>;
const SOURCES = ["document", "staff", "ai_suggested", "estimated"] as const;

function initialDrafts(paper: AllocationPaper): Drafts {
  return Object.fromEntries(paper.questions.map((question) => [
    question.questionId,
    Object.fromEntries((allocationDraft(question)?.targets ?? []).map((target) => [target.key, String(target.maximum)])),
  ]));
}

/** Every paper with theory questions and whether its marks still rely on an estimate. */
export function TheoryAllocationsOverview({ papers, basePath }: { papers: AllocationPaperSummary[]; basePath: string }) {
  const t = useTranslations("admin.theoryMarking.allocation");
  return (
    <section className={cn(team.card, directory.tableWrap)}>
      <p className={styles.lede}>{t("overviewBody")}</p>
      {papers.length === 0 ? <p className={team.empty}>{t("empty")}</p> : (
        <table className={team.table} data-testid="allocation-overview">
          <thead><tr><th>{t("paper")}</th><th>{t("questionsHeading")}</th><th>{t("marks")}</th><th><span className="sr-only">{t("review")}</span></th></tr></thead>
          <tbody>
            {papers.map((paper) => {
              const name = [paper.title ?? paper.subject, paper.year].filter(Boolean).join(" · ");
              return (
                <tr key={paper.paperId}>
                  <td><span className={styles.cellStrong}>{name}</span>{paper.title ? <span className={styles.subtle}>{paper.subject}</span> : null}</td>
                  <td>{paper.questions}</td>
                  <td>
                    <span className={cn(team.badge, styles.statusBadge)} data-status={paper.needsMarks > 0 ? "needs_attention" : "marked"}>
                      {paper.needsMarks > 0 ? t("estimated", { count: paper.needsMarks }) : t("ready")}
                    </span>
                    {paper.proposed > 0 ? <span className={styles.subtle}>{t("waiting", { count: paper.proposed })}</span> : null}
                  </td>
                  <td><Link className={styles.rowAction} href={`${basePath}${submissionQuery({ tab: "marks", paper: paper.paperId })}`} aria-label={t("reviewFor", { paper: name })}>{t("review")}</Link></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function TheoryAllocationsPaper({ paper, basePath, canEdit }: { paper: AllocationPaper; basePath: string; canEdit: boolean }) {
  const t = useTranslations("admin.theoryMarking.allocation");
  const f = useFormatter();
  const router = useRouter();
  const [drafts, setDrafts] = useState<Drafts>(() => initialDrafts(paper));
  const [selected, setSelected] = useState<string[]>(() => paper.questions.filter((question) => question.proposed).map((question) => question.questionId));
  const [fromDocument, setFromDocument] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [pending, startTransition] = useTransition();

  const read = (question: AllocationQuestionState) => {
    const base = allocationDraft(question);
    const targets = (base?.targets ?? []).map((target) => ({ ...target, maximum: Number(drafts[question.questionId]?.[target.key]?.replace(",", ".")) || Number.NaN }));
    const maximum = targets.reduce((sum, target) => sum + target.maximum, 0);
    return { targets, maximum, problem: allocationProblem(maximum, targets, question.nodes.map((node) => node.key)) };
  };
  const editable = paper.questions.filter((question) => question.state !== "recorded" && allocationDraft(question));
  const open = paper.questions.filter((question) => question.state !== "recorded" && question.state !== "approved").length;
  const chosen = editable.filter((question) => selected.includes(question.questionId));
  const invalid = chosen.some((question) => read(question).problem);

  const suggest = () => startTransition(async () => {
    const result = await suggestAllocationsAction(paper.paperId);
    setNotice(result.ok ? { text: t("suggested", { count: result.suggested, rejected: result.rejected }), error: false } : { text: t(`error.${result.error}`), error: true });
    router.refresh();
  });
  const approve = () => startTransition(async () => {
    const result = await approveAllocationsAction({
      fromDocument,
      items: chosen.map((question) => {
        const { targets, maximum } = read(question);
        return { questionId: question.questionId, revision: question.revision, targets, maximum };
      }),
    });
    setNotice(result.ok ? { text: t("approved", { count: result.approved }), error: false } : { text: t(`error.${result.error}`), error: true });
    if (result.ok) setSelected([]);
    router.refresh();
  });

  return (
    <>
      <Link className={team.ghost} href={`${basePath}${submissionQuery({ tab: "marks" })}`}>{t("allPapers")}</Link>
      <section className={cn(team.card, styles.question)}>
        <div className={styles.questionHead}>
          <h2 className={styles.questionTitle}>{[paper.subject, paper.examination, paper.year].filter(Boolean).join(" · ")}</h2>
          {canEdit && open > 0 ? (
            <button type="button" className={team.secondary} disabled={pending} onClick={suggest} data-testid="suggest-marks">
              {pending ? <Loader2 size={16} className={styles.spin} aria-hidden="true" /> : <Sparkles size={16} aria-hidden="true" />}{t("suggest")}
            </button>
          ) : null}
        </div>
        <p className={styles.subtle}>{t("paperBody")}</p>
        {notice ? <p className={cn(team.status, notice.error ? team.statusError : team.statusOk)} role="status">{notice.text}</p> : null}
        <ul className={styles.allocationList}>
          {paper.questions.map((question) => {
            const base = allocationDraft(question);
            const fixed = question.state === "recorded";
            const current = fixed ? null : read(question);
            const source = SOURCES.find((value) => value === base?.source) ?? "estimated";
            const label = t("question", { number: question.number ?? "—" });
            return (
              <li key={question.questionId} data-testid="allocation-question" data-state={question.state}>
                <div className={styles.allocationHead}>
                  <label className={styles.allocationCheck}>
                    {canEdit && !fixed && base ? (
                      <input type="checkbox" checked={selected.includes(question.questionId)}
                        onChange={() => setSelected((ids) => (ids.includes(question.questionId) ? ids.filter((id) => id !== question.questionId) : [...ids, question.questionId]))} />
                    ) : null}
                    <strong>{label}</strong>
                  </label>
                  <span className={cn(team.badge, styles.statusBadge)} data-status={fixed || question.state === "approved" ? "marked" : "needs_attention"}>
                    {fixed ? t("source.recorded") : t(question.proposed ? "source.proposed" : `source.${source}`)}
                  </span>
                </div>
                <p className={styles.allocationText}><RichInline source={question.text.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\s+/g, " ").slice(0, 220)} /></p>
                {question.state === "conflict" ? <p className={styles.note}>{t("conflict")}</p> : null}
                {fixed ? (
                  <p className={styles.subtle}>{question.nodes.map((node) => node.marks !== null && node.label ? `(${node.label}) ${f.number(node.marks)}` : null).filter(Boolean).join(" · ")
                    || t("total", { total: f.number(question.recordedMaximum ?? 0) })}</p>
                ) : base ? (
                  <>
                    <div className={styles.allocationParts}>
                      {base.targets.map((target) => {
                        const id = `marks-${question.questionId}-${target.key || "whole"}`;
                        return (
                          <div key={target.key}>
                            <label htmlFor={id}>{target.key ? target.key.split("/").map((part) => `(${part})`).join("") : t("whole")}</label>
                            <input id={id} className={styles.markInput} inputMode="decimal" disabled={!canEdit || pending} value={drafts[question.questionId]?.[target.key] ?? ""}
                              onChange={(event) => {
                                const { value } = event.target;
                                setDrafts((all) => ({ ...all, [question.questionId]: { ...all[question.questionId], [target.key]: value } }));
                                setSelected((ids) => (ids.includes(question.questionId) ? ids : [...ids, question.questionId]));
                              }} />
                          </div>
                        );
                      })}
                      <p className={styles.allocationTotal}>{current?.problem ? t("invalid") : t("total", { total: f.number(current?.maximum ?? 0) })}</p>
                    </div>
                    {base.rationale ? <p className={styles.subtle}>{base.rationale}</p> : null}
                  </>
                ) : <p className={styles.warning}>{t("unavailable")}</p>}
              </li>
            );
          })}
        </ul>
        {canEdit && editable.length > 0 ? (
          <div className={styles.allocationFoot}>
            <label className={styles.allocationCheck}>
              <input type="checkbox" checked={fromDocument} onChange={(event) => setFromDocument(event.target.checked)} />
              <span>{t("fromDocument")}</span>
            </label>
            <button type="button" className={team.primary} disabled={!chosen.length || invalid || pending} onClick={approve} data-testid="approve-marks">{t("approve", { count: chosen.length })}</button>
          </div>
        ) : null}
      </section>
    </>
  );
}
