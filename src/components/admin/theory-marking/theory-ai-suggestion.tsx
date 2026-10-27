"use client";

import { AlertTriangle, Check, RefreshCw, Sparkles, X } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import type { MarkingQuestion } from "@/lib/admin/theory-marking";
import { theoryAiAcceptable, theoryAiPendingBlocksRun, type TheoryAiError, type TheoryAiPoint, type TheoryAiRun, type TheoryAiSettings } from "@/lib/admin/theory-ai-marking";
import { cn } from "@/utils/cn";
import team from "@/components/admin/admin-team.module.css";
import styles from "@/components/admin/theory-marking/theory-marking.module.css";

export type TheoryAiBusy = "run" | "accept" | "dismiss" | "authorise" | null;

function failureGroup(code: string | null) {
  if (code === "timeout") return "timeout";
  if (code === "rate_limited") return "busy";
  if (code === "malformed_output" || code === "invalid_result" || code === "empty_output" || code === "truncated" || code === "content_filtered") return "invalid";
  if (code === "abandoned") return "interrupted";
  return "unavailable";
}

export function TheoryAiSuggestion({
  question,
  run,
  settings,
  readOnly,
  locked,
  busy,
  error,
  onRun,
  onAccept,
  onDismiss,
  onAuthorise,
}: {
  question: MarkingQuestion;
  run: TheoryAiRun | null;
  settings: TheoryAiSettings;
  readOnly: boolean;
  locked: boolean;
  busy: TheoryAiBusy;
  error: TheoryAiError | null;
  onRun: () => void;
  onAccept: () => void;
  onDismiss: () => void;
  onAuthorise: () => void;
}) {
  const t = useTranslations("admin.theoryMarking.ai");
  const f = useFormatter();
  if (!settings.enabled && !run) return null;

  const headingId = `ai-${question.attemptQuestionId}`;
  const acceptable = theoryAiAcceptable(run);
  const runCount = run?.runCount ?? 0;
  const canRun = settings.enabled && !readOnly && !locked && !theoryAiPendingBlocksRun(run?.status ?? "") && runCount < settings.runLimit && busy === null;
  const succeeded = run?.status === "succeeded" ? run : null;
  const band = succeeded?.confidence == null
    ? null
    : succeeded.confidence >= settings.suggestMinimum ? "high" : succeeded.confidence >= Math.min(0.5, settings.suggestMinimum) ? "medium" : "low";
  const targetLabel = (key: string) => question.scheme.targets.find((target) => target.key === key)?.label ?? key;
  const targetMaximum = (key: string) => question.scheme.targets.find((target) => target.key === key)?.maximum ?? 0;
  const partMarks = succeeded?.suggestedMarks
    ? Object.entries(succeeded.suggestedMarks).filter(([key]) => key !== "")
    : [];

  function pointList(points: TheoryAiPoint[], kind: "satisfied" | "missing") {
    if (points.length === 0) return null;
    return (
      <div>
        <p className={styles.aiListTitle}>{t(kind === "satisfied" ? "satisfiedTitle" : "missingTitle")}</p>
        <ul className={styles.aiPoints} data-kind={kind}>
          {points.map((point, index) => (
            <li key={`${kind}-${index}`}>
              <span className={styles.aiPointHead}>
                {kind === "satisfied" ? <Check size={14} aria-hidden="true" /> : <X size={14} aria-hidden="true" />}
                <span>{point.targetKey ? `${t("partPrefix", { label: targetLabel(point.targetKey) })} ` : ""}{point.text}</span>
                <span className={styles.partMarks}>{t("pointMarks", { awarded: f.number(point.awarded), marks: f.number(point.marks) })}</span>
              </span>
              {point.evidence ? <q className={styles.aiEvidence}>{point.evidence}</q> : null}
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <section className={styles.ai} aria-labelledby={headingId} data-decision={succeeded?.decision ?? run?.status ?? "none"}>
      <header className={styles.aiHead}>
        <h3 id={headingId} className={styles.aiTitle}><Sparkles size={15} aria-hidden="true" />{t("title")}</h3>
        <span className={cn(team.badge, styles.maxBadge)}>{t("pilot")}</span>
      </header>
      <p className={styles.subtle}>{t("hint")}</p>

      {busy === "run" ? <p className={styles.aiStatus} role="status">{t("running")}</p> : null}

      {busy !== "run" && !run ? <p className={styles.subtle}>{t("empty")}</p> : null}

      {busy !== "run" && run?.status === "pending" ? <p className={styles.aiStatus} role="status">{t("pending")}</p> : null}

      {busy !== "run" && run?.status === "failed" ? (
        <p className={styles.warning} role="status">{t(`failure.${failureGroup(run.errorCode)}`)}</p>
      ) : null}

      {busy !== "run" && succeeded ? (
        <div className={styles.aiBody}>
          {succeeded.decision === "suggested" ? (
            <p className={styles.aiMark}>
              {t("suggestedMark", { awarded: f.number(succeeded.suggestedTotal ?? 0), maximum: f.number(succeeded.maximumTotal ?? 0) })}
            </p>
          ) : (
            <div className={styles.aiReview}>
              <span className={cn(team.badge, styles.warnBadge)}><AlertTriangle size={13} aria-hidden="true" />{t("needsReview")}</span>
              {succeeded.suggestedTotal !== null && succeeded.maximumTotal !== null ? (
                <span className={styles.subtle}>{t("tentativeMark", { awarded: f.number(succeeded.suggestedTotal), maximum: f.number(succeeded.maximumTotal) })}</span>
              ) : null}
            </div>
          )}
          {partMarks.length > 0 ? (
            <ul className={styles.aiParts}>
              {partMarks.map(([key, value]) => (
                <li key={key}>{t("partMark", { label: targetLabel(key), awarded: f.number(value), maximum: f.number(targetMaximum(key)) })}</li>
              ))}
            </ul>
          ) : null}
          {succeeded.providerCalled && succeeded.confidence !== null && band ? (
            <p className={styles.subtle}>
              {t("confidence", { percent: f.number(Math.round(succeeded.confidence * 100)), band: t(`band.${band}`) })} {t("confidenceNote")}
            </p>
          ) : null}
          {!succeeded.providerCalled && succeeded.decision === "suggested" ? <p className={styles.subtle}>{t("deterministic")}</p> : null}
          {succeeded.reviewReasons.length > 0 ? (
            <ul className={styles.blockers}>
              {succeeded.reviewReasons.map((reason) => <li key={reason}>{t(`reason.${reason}`)}</li>)}
            </ul>
          ) : null}
          {succeeded.marksChanged && succeeded.markerAction === null ? <p className={styles.note}>{t("marksChanged")}</p> : null}
          {succeeded.authorityChanged && succeeded.markerAction === null ? <p className={styles.note}>{t("guideChanged")}</p> : null}
          {pointList(succeeded.satisfiedPoints, "satisfied")}
          {pointList(succeeded.missingPoints, "missing")}
          {succeeded.reason ? (
            <div>
              <p className={styles.aiListTitle}>{t("explanation")}</p>
              <p className={styles.aiReason}>{succeeded.reason}</p>
            </div>
          ) : null}
          {succeeded.markerAction === "accepted" ? <p className={styles.aiStatus} data-tone="good" role="status">{t("accepted")}</p> : null}
          {succeeded.markerAction === "dismissed" ? <p className={styles.aiStatus} role="status">{t("dismissed")}</p> : null}
          <p className={styles.subtle}>{t("meta", { model: succeeded.model, when: succeeded.createdAt ? f.dateTime(new Date(succeeded.createdAt), { dateStyle: "medium", timeStyle: "short" }) : "—" })}</p>
        </div>
      ) : null}

      {error ? <p className={cn(team.status, team.statusError)} role="alert">{t(`error.${error}`)}</p> : null}

      {!readOnly ? (
        <div className={styles.aiActions}>
          {acceptable && !locked ? (
            <button type="button" className={team.primary} disabled={busy !== null} onClick={onAccept}>
              {busy === "accept" ? t("accepting") : t("accept")}
            </button>
          ) : null}
          {succeeded && succeeded.markerAction === null && !locked ? (
            <button type="button" className={team.secondary} disabled={busy !== null} onClick={onDismiss}>{t("ignore")}</button>
          ) : null}
          {settings.enabled && run?.status === "pending" ? (
            <button type="button" className={team.secondary} disabled={busy !== null} onClick={onAuthorise}>{t("allowAgain")}</button>
          ) : null}
          {settings.enabled ? (
            <button type="button" className={team.secondary} disabled={!canRun} onClick={onRun}>
              <RefreshCw size={14} aria-hidden="true" />{run ? t("runAgain") : t("run")}
            </button>
          ) : null}
          {settings.enabled && runCount > 0 ? <span className={styles.subtle}>{t("runsUsed", { used: runCount, limit: settings.runLimit })}</span> : null}
        </div>
      ) : null}
    </section>
  );
}
