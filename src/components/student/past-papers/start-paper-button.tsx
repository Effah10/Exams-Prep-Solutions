"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import styles from "@/components/student/student-subjects.module.css";
import { Dialog } from "@/components/ui/dialog";
import { objectiveOptionsAction, continueExamSittingAction, startExamSittingAction, startPastPaperAction } from "@/lib/student/past-papers/actions";

const FULL_EXAM_FOLLOW_ON_KEY = "eps:full-exam-follow-on";

export function rememberFullExamFollowOn(attemptId: string, theoryPaperId: string) {
  try {
    sessionStorage.setItem(`${FULL_EXAM_FOLLOW_ON_KEY}:${attemptId}`, theoryPaperId);
  } catch {
    /* private mode */
  }
}

export function takeFullExamFollowOn(attemptId: string): string | null {
  try {
    const key = `${FULL_EXAM_FOLLOW_ON_KEY}:${attemptId}`;
    const value = sessionStorage.getItem(key);
    if (value) sessionStorage.removeItem(key);
    return value;
  } catch {
    return null;
  }
}

export function StartPaperButton({
  paperId,
  label,
  duration,
  instructions,
  questionCount = null,
  answerCount = null,
  selectionSections = [],
  paperType = "objective",
  ranking = null,
  followOnTheoryPaperId = null,
  scope = null,
  rankingExcluded = null,
  triggerClassName,
  testId,
  examSitting = null,
  componentSummaries = [],
  continueAttemptId = null,
  previewHeading = null,
}: {
  paperId: string;
  label: string;
  duration: number;
  instructions: string | null;
  questionCount?: number | null;
  answerCount?: number | null;
  selectionSections?: { label: string; title: string | null; mode: "all" | "choose"; pick: number | null }[];
  paperType?: string;
  ranking?: { participate: boolean; nickname: string | null } | null;
  followOnTheoryPaperId?: string | null;
  scope?: "objective" | "theory" | null;
  rankingExcluded?: "component" | "section" | "practice" | null;
  triggerClassName?: string;
  testId?: string;
  examSitting?: { groupId: string; mode: "full" | "objectives" | "component" | "theory"; componentKey?: string } | null;
  componentSummaries?: Array<{
    label: string;
    instructions: string | null;
    selectionSections?: { label: string; title: string | null; mode: "all" | "choose"; pick: number | null }[];
  }>;
  continueAttemptId?: string | null;
  previewHeading?: string | null;
}) {
  const t = useTranslations("student.pastPapers");
  const exams = useTranslations("student.exams");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<"start" | "startLimit" | null>(null);
  const [open, setOpen] = useState(false);
  const [options,setOptions] = useState<Awaited<ReturnType<typeof objectiveOptionsAction>>>(null);
  const [choices,setChoices] = useState<Record<string,number[]>>({});
  const prepare = () => {
    setError(null);
    setOpen(true);
    setOptions(null);
    setChoices({});
    start(async () => {
      const group = examSitting && ["full","objectives"].includes(examSitting.mode) ? examSitting.groupId : null;
      const list = await objectiveOptionsAction(continueAttemptId || group ? null : paperId,group,continueAttemptId).catch(()=>null);
      setOptions(list);
      setError(list ? null : "start");
    });
  };
  const ready = options?.every(p => p.groups.every((_,i) => Number.isInteger(choices[p.id]?.[i])));
  const begin = () => start(async () => {
    setError(null);
    const result = continueAttemptId
      ? await continueExamSittingAction({ attemptId: continueAttemptId, choices, clientRequestId: crypto.randomUUID() })
      : examSitting
        ? await startExamSittingAction({
            groupId: examSitting.groupId,
            mode: examSitting.mode,
            componentKey: examSitting.componentKey ?? null,
            choices, clientRequestId: crypto.randomUUID(),
          })
        : await startPastPaperAction({
            paperId,
            choices, clientRequestId: crypto.randomUUID(),
            followOnTheoryPaperId,
            scope,
          });
    if (result.status === "ok") {
      if ("followOnTheoryPaperId" in result && typeof result.followOnTheoryPaperId === "string") {
        rememberFullExamFollowOn(result.data.attemptId, result.followOnTheoryPaperId);
      }
      router.push(result.href);
    } else {
      setOpen(false);
      setError(result.code === "start_limit" ? "startLimit" : "start");
    }
  });
  const rankingNote = rankingExcluded === "component"
    ? t("rankingExcludedComponent")
    : rankingExcluded === "practice"
    ? t("rankingExcludedPractice")
    : rankingExcluded === "section"
      ? t("rankingExcludedSection")
      : paperType === "theory"
      ? ranking?.participate && ranking.nickname
        ? t("rankingOn", { nickname: ranking.nickname })
        : ranking
          ? t("rankingOff")
          : t("rankingTheory")
      : ranking?.participate && ranking.nickname
        ? t("rankingOn", { nickname: ranking.nickname })
        : ranking
          ? t("rankingOff")
          : null;

  return (
    <div>
      <button
        className={triggerClassName ?? styles.topicPractice}
        type="button"
        disabled={pending}
        onClick={prepare}
        data-testid={testId}
      >
        {label}
      </button>
      {error ? <p className={styles.practiceNote} role="alert">{t(`errors.${error}`)}</p> : null}
      <Dialog open={open} onClose={() => setOpen(false)} title={exams("prepareTitle")} description={exams("prepareBody")}>
        <div className={styles.practiceBody} data-testid="exam-prepare">
          {previewHeading ? (
            <p className={styles.practiceNote}>
              <strong>{previewHeading}</strong>{" · "}{exams("componentDuration", { duration })}
            </p>
          ) : null}
          {questionCount && !options?.length ? <p className={styles.practiceNote}>{t("previewQuestionCount", { count: questionCount })}</p> : null}
          {answerCount ? <p className={styles.practiceNote}>{t("previewAnswerCount", { count: answerCount })}</p> : null}
          {componentSummaries.length ? componentSummaries.map((component) => (
            <section key={component.label}>
              <p className={styles.practiceNote}><strong>{component.label}</strong></p>
              {(component.selectionSections ?? []).map((section) => (
                <p key={section.label} className={styles.practiceNote}>
                  {section.mode === "choose"
                    ? t("previewSectionChoose", { section: section.title ? `${section.label}: ${section.title}` : section.label, pick: section.pick ?? 0 })
                    : t("previewSectionAll", { section: section.title ? `${section.label}: ${section.title}` : section.label })}
                </p>
              ))}
              {component.instructions ? <p className={styles.practiceNote}>{component.instructions}</p> : null}
            </section>
          )) : (
            <>
              {selectionSections.map((section) => (
                <p key={section.label} className={styles.practiceNote}>
                  {section.mode === "choose"
                    ? t("previewSectionChoose", { section: section.title ? `${section.label}: ${section.title}` : section.label, pick: section.pick ?? 0 })
                    : t("previewSectionAll", { section: section.title ? `${section.label}: ${section.title}` : section.label })}
                </p>
              ))}
              {instructions ? (
                <p className={styles.practiceNote}>
                  <strong>{exams("prepareInstructions")}</strong>
                  <br />
                  {instructions}
                </p>
              ) : null}
            </>
          )}
          <p className={styles.practiceNote}>{t("timerWarning")}</p>
          <p className={styles.practiceNote}>{exams("prepareNoAttempt")}</p>
          {rankingNote ? <p className={styles.practiceNote}>{rankingNote}</p> : null}
          {options?.map(p => {
            const required = p.groups.reduce((n,g)=>n-(g.options.length-1)*(g.options[0][1]-g.options[0][0]+1),p.available);
            return <section key={p.id}>
              <strong>{p.title}</strong>
              <p>{exams("optionCount",{available:p.available,required})}</p>
              {p.groups.map((g,i)=><fieldset key={i}>
                <legend>{g.label}</legend>
                {g.options.map(([from,to],j)=><label key={j} style={{display:"block"}}>
                  <input type="radio" name={p.id+i} checked={choices[p.id]?.[i]===j} onChange={()=>{
                    setChoices(old=>{
                      const values=[...(old[p.id]??[])];
                      values[i]=j;
                      return {...old,[p.id]:values};
                    });
                  }}/> {exams("optionRange",{from,to})}
                </label>)}
              </fieldset>)}
            </section>;
          })}
          {error && <p role="alert">{t(`errors.${error}`)}</p>}
          <div className={styles.practiceActions}>
            <button className={styles.practicePrimary} type="button" disabled={pending || !ready} onClick={begin} data-testid="exam-confirm-ready">
              {pending ? t("starting") : exams("confirmReady")}
            </button>
            <button className={styles.practiceSecondary} type="button" disabled={pending} onClick={() => setOpen(false)}>{exams("backToCatalogue")}</button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
