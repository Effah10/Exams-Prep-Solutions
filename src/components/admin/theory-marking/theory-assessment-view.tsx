"use client";

import { AlertTriangle, ArrowLeft, CheckCircle2, Loader2, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useState, useTransition } from "react";

import { TheoryPartTree, TheoryStem } from "@/components/content/theory-question-content";
import { Dialog } from "@/components/ui/dialog";
import { TheoryTeacherDraft } from "@/components/admin/theory-marking/theory-teacher-draft";
import {
  markSubmissionsWithAiAction,
  releaseAiAssessmentAction,
  remarkSubmissionAction,
  withholdAiAssessmentAction,
  type SubmissionActionResult,
} from "@/lib/admin/theory-submission-actions";
import type { MarkingQuestion, TheoryAssessmentDetail } from "@/lib/admin/theory-marking";
import { isOversightFlag, submissionReason } from "@/lib/admin/theory-submissions";
import { cn } from "@/utils/cn";
import team from "@/components/admin/admin-team.module.css";
import directory from "@/components/admin/students/admin-students.module.css";
import styles from "@/components/admin/theory-marking/theory-marking.module.css";

const REFRESH_MS = 3000;
const REFERENCES = ["approved_suggestion", "model_answer", "unconfirmed_answer", "provisional"] as const;
const SOURCES = ["recorded", "document", "staff", "ai_suggested", "estimated"] as const;

export function TheoryAssessmentView({ detail, backHref }: { detail: TheoryAssessmentDetail; backHref: string }) {
  const t = useTranslations("admin.theoryMarking");
  const f = useFormatter();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [withhold, setWithhold] = useState(false);
  const [reason, setReason] = useState("");
  const { state, assessment } = detail;
  const marked = state.status === "marked";
  const reasonKey = submissionReason(state.reason);

  useEffect(() => {
    if (state.status !== "processing") return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [router, state.status]);

  const run = (action: () => Promise<SubmissionActionResult>, done: "started" | "released" | "withheld") => startTransition(async () => {
    const result = await action();
    setNotice(result.ok ? { text: t(`done.${done}`), error: false } : { text: t(`actionError.${result.error}`), error: true });
    if (result.ok) setWithhold(false);
    router.refresh();
  });
  const markWithAi = () => run(async () => {
    const result = await markSubmissionsWithAiAction([detail.attemptId]);
    if (!result.ok) return result;
    return result.started > 0 ? { ok: true } : { ok: false, error: result.error ?? "failed" };
  }, "started");

  const when = (value: string | null) => (value ? f.dateTime(new Date(value), { dateStyle: "medium", timeStyle: "short" }) : "—");
  const marksFor = (question: MarkingQuestion) => question.scheme.targets.map((target) => question.marks[target.key]);
  const questionTotal = (question: MarkingQuestion) => {
    const marks = marksFor(question);
    return marks.length && marks.every((value) => value !== undefined) ? marks.reduce((sum, value) => sum + value, 0) : null;
  };

  const partNotes = (question: MarkingQuestion, key: string) => {
    const target = question.scheme.targets.find((item) => item.key === key);
    if (!target) return null;
    const note = question.ai?.parts.find((item) => item.key === key);
    const awarded = question.marks[key];
    return (
      <div className={styles.aiPart} data-testid="ai-part">
        <p className={styles.partScore}>
          {awarded === undefined ? t("notMarkedYet", { maximum: f.number(target.maximum) }) : t("awardedOf", { awarded: f.number(awarded), maximum: f.number(target.maximum) })}
        </p>
        {note ? (
          <dl className={styles.aiNotes}>
            {(["feedback", "mistakes", "improvement", "correctAnswer"] as const).map((field) => note[field] ? (
              <div key={field}><dt>{t(`note.${field}`)}</dt><dd>{note[field]}</dd></div>
            ) : null)}
          </dl>
        ) : null}
      </div>
    );
  };

  return (
    <div className={team.page}>
      <Link href={backHref} className={cn(team.ghost, directory.backLink)}><ArrowLeft size={15} aria-hidden="true" />{t("backToQueue")}</Link>
      <header className={team.head}>
        <div>
          <h1 className={team.title}>{t("markTitle", { name: detail.studentName })}</h1>
          <p className={team.subtitle}>{[detail.subjectName, detail.paper.title, detail.paper.year].filter(Boolean).join(" · ")}</p>
        </div>
        <span className={cn(team.badge, styles.statusBadge)} data-status={state.status} data-testid="submission-status">{t(`status.${state.status}`)}</span>
      </header>
      {notice ? <p className={cn(team.status, notice.error ? team.statusError : team.statusOk)} role="status">{notice.text}</p> : null}

      <div className={directory.layout}>
        <div className={directory.column}>
          {state.teacherDraft && !marked ? <TheoryTeacherDraft detail={detail} /> : detail.questions.map((question, index) => {
            const number = question.sourceNumber ?? index + 1;
            const total = questionTotal(question);
            const keys = new Set(question.nodes.map((node) => node.key));
            const flags = question.ai?.flags.filter(isOversightFlag) ?? [];
            const questionReason = question.ai && !question.ai.willRetry ? submissionReason(question.ai.reason) : null;
            const reference = REFERENCES.find((value) => value === question.ai?.referenceSource);
            return (
              <section key={question.attemptQuestionId} className={cn(team.card, styles.question)} aria-labelledby={`heading-${question.attemptQuestionId}`}>
                <header className={styles.questionHead}>
                  <h2 id={`heading-${question.attemptQuestionId}`} className={styles.questionTitle}>{t("questionNumber", { number })}</h2>
                  <span className={cn(team.badge, styles.maxBadge)}>
                    {total !== null ? t("awardedOf", { awarded: f.number(total), maximum: f.number(question.scheme.maximum ?? 0) }) : t("marksShort", { marks: f.number(question.scheme.maximum ?? 0) })}
                  </span>
                </header>
                {flags.map((flag) => <p key={flag} className={styles.note}>{t(`flag.${flag}`)}</p>)}
                {questionReason && !marked ? <p className={styles.warning}>{t(`reason.${questionReason}`)}</p> : null}
                {question.contentChanged ? <p className={styles.note}>{t("contentChanged")}</p> : null}
                <TheoryStem stem={question.questionText} nodes={question.nodes} className={styles.prompt} />
                <TheoryPartTree
                  nodes={question.nodes}
                  classNames={{ tree: styles.tree, part: styles.part, label: styles.partLabel, prompt: styles.prompt }}
                  renderAnswer={(node) => {
                    const response = question.responses[node.key]?.trim();
                    return (
                      <>
                        {node.answerable ? (
                          <div className={styles.response}>
                            <p className={styles.responseHeading}>{t("studentResponse")}</p>
                            {response ? <p className={styles.responseText}>{response}</p> : <p className={styles.noResponse}>{t("noResponse")}</p>}
                          </div>
                        ) : null}
                        {partNotes(question, node.key)}
                      </>
                    );
                  }}
                />
                {question.scheme.targets.filter((target) => !keys.has(target.key)).map((target) => <div key={target.key || "whole"}>{partNotes(question, target.key)}</div>)}
                {question.ai?.summary ?? question.comment ? <p className={styles.summary}><strong>{t("overallFeedback")}</strong> {question.ai?.summary ?? question.comment}</p> : null}
                <p className={styles.subtle}>
                  {t(`marksSource.${SOURCES.find((value) => value === question.scheme.source) ?? "estimated"}`)}
                  {question.ai?.approvedGuide ? ` · ${t("reference.guide")}` : reference ? ` · ${t(`reference.${reference}`)}` : null}
                </p>
                {question.guide.length > 0 ? (
                  <details className={styles.guide}>
                    <summary>{t("guideTitle", { count: question.guide.length })}</summary>
                    <ul>{question.guide.map((point, pointIndex) => <li key={pointIndex}>{point.partLabel ? <span className={styles.guidePart}>({point.partLabel}) </span> : null}{point.pointText}</li>)}</ul>
                  </details>
                ) : null}
              </section>
            );
          })}
        </div>

        <aside className={directory.aside} aria-label={t("panelLabel")}>
          <section className={cn(team.card, directory.section, styles.panel)}>
            {marked && assessment.awardedTotal !== null ? (
              <>
                <p className={styles.total}>{t("totalValue", { awarded: f.number(assessment.awardedTotal), maximum: f.number(assessment.maximumTotal ?? 0) })}</p>
                <p className={styles.subtle}>{t("releasedOn", { percentage: f.number(assessment.percentage ?? 0), when: when(assessment.assessedAt) })}</p>
                <p className={styles.subtle}><CheckCircle2 size={14} aria-hidden="true" /> {detail.markedByAi ? t("markedByAi") : t("markedByPerson", { name: assessment.assessedByName ?? t("formerAdmin") })}</p>
              </>
            ) : (
              <div role="status" aria-live="polite">
                <p className={styles.total}>{t("progressShort", { completed: state.completed, total: state.total })}</p>
                {state.status === "processing" ? (
                  <p className={styles.subtle}><Loader2 size={14} className={styles.spin} aria-hidden="true" /> {t("processingBody")}</p>
                ) : reasonKey ? <p className={styles.note}><AlertTriangle size={14} aria-hidden="true" /> {t(`reason.${reasonKey}`)}</p> : null}
                {detail.holdReason ? <p className={styles.subtle}>{t("holdReason", { reason: detail.holdReason })}</p> : null}
              </div>
            )}
            {state.canMark ? (
              <button type="button" className={team.primary} disabled={pending} onClick={markWithAi} data-testid="mark-with-ai">
                <Sparkles size={16} aria-hidden="true" />{t(state.status === "failed" ? "action.retry" : "action.mark")}
              </button>
            ) : null}
            {state.canRelease && !state.teacherDraft ? (
              <button type="button" className={team.primary} disabled={pending} onClick={() => run(() => releaseAiAssessmentAction(detail.attemptId), "released")} data-testid="release-ai">
                {t("action.release")}
              </button>
            ) : null}
            {state.held && state.active === 0 && !state.teacherDraft ? (
              <button type="button" className={team.secondary} disabled={pending} onClick={() => run(() => remarkSubmissionAction(detail.attemptId), "started")}>{t("action.remark")}</button>
            ) : null}
            {!state.held && !state.teacherDraft && (marked ? detail.markedByAi : state.completed > 0) ? (
              <button type="button" className={team.ghost} disabled={pending} onClick={() => setWithhold(true)} data-testid="withhold-ai">{t("action.withhold")}</button>
            ) : null}
            <dl className={styles.panelFacts}>
              <div><dt>{t("submitted")}</dt><dd>{when(detail.submittedAt)}</dd></div>
              <div><dt>{t("timeUsed")}</dt><dd>{detail.timeUsedSeconds === null ? "—" : t("minutes", { minutes: Math.max(1, Math.round(detail.timeUsedSeconds / 60)) })}</dd></div>
              <div><dt>{t("answers")}</dt><dd>{t("answeredSplit", { answered: detail.answered, unanswered: detail.unanswered })}</dd></div>
            </dl>
          </section>
        </aside>
      </div>

      <Dialog open={withhold} onClose={() => !pending && setWithhold(false)} title={t("withholdTitle")} description={t("withholdBody")}>
        <div className={directory.dialogBody}>
          <label className={styles.markLabel} htmlFor="withhold-reason">{t("withholdReason")}</label>
          <textarea id="withhold-reason" className={styles.comment} rows={3} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
          <div className={directory.dialogActions}>
            <button type="button" className={team.secondary} disabled={pending} onClick={() => setWithhold(false)}>{t("cancel")}</button>
            <button type="button" className={team.danger} disabled={pending || reason.trim().length < 3} onClick={() => run(() => withholdAiAssessmentAction(detail.attemptId, reason), "withheld")}>{t("action.withhold")}</button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
