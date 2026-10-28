"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

import {
  approveTheoryAutoGuideAction,
  disableTheoryAutoGuideAction,
  loadTheoryAutoGuideAction,
} from "@/lib/admin/theory-auto-guide-actions";
import {
  allocatedCents,
  guideAfterReload,
  guideDraftFromView,
  guideDraftProblems,
  type GuideDraft,
  type TheoryAutoGuideView,
} from "@/lib/admin/theory-auto-guide";
import type { TheoryAutoProcessingStatus } from "@/lib/admin/theory-auto-processing";
import { TheoryAutoProcessingBanner } from "@/components/admin/theory-marking/theory-auto-processing-banner";
import team from "@/components/admin/admin-team.module.css";
import styles from "@/components/admin/theory-marking/theory-marking.module.css";

function problemMessage(t: ReturnType<typeof useTranslations<"admin.theoryMarking.autoGuide">>, problem: string) {
  switch (problem) {
    case "partial_credit_rules":
      return t("errors.partial_credit_rules");
    case "criterion_text":
      return t("errors.criterion_text");
    case "criterion_marks":
      return t("errors.criterion_marks");
    case "allocation_mismatch":
      return t("errors.allocation_mismatch");
    case "criteria_required":
      return t("errors.criteria_required");
    case "unsupported_answer":
      return t("errors.unsupported_answer");
    case "forbidden":
      return t("errors.forbidden");
    case "unavailable":
      return t("errors.unavailable");
    default:
      return t("errors.invalid");
  }
}

export function TheoryAutoGuideForm({
  initial,
  fixture = false,
  fixtureStale = false,
  processing = null,
  showProcessing = true,
}: {
  initial: TheoryAutoGuideView;
  /** Visual fixture only. Approval stays in the browser. */
  fixture?: boolean;
  fixtureStale?: boolean;
  processing?: TheoryAutoProcessingStatus | null;
  /** When false, the parent already showed the processing banner. */
  showProcessing?: boolean;
}) {
  const t = useTranslations("admin.theoryMarking.autoGuide");
  const [view, setView] = useState(initial);
  const [draft, setDraft] = useState<GuideDraft>(() => guideDraftFromView(initial));
  const [baseline, setBaseline] = useState(() => JSON.stringify(guideDraftFromView(initial)));
  const [problems, setProblems] = useState<string[]>([]);
  const [notice, setNotice] = useState<"saved" | "disabled" | "reloaded" | null>(null);
  const [stale, setStale] = useState(false);
  const [pending, setPending] = useState<"approve" | "disable" | "reload" | null>(null);
  const [staleOnce, setStaleOnce] = useState(fixtureStale);
  const dirty = JSON.stringify(draft) !== baseline;
  const allocated = allocatedCents(draft) / 100;
  const maximum = view.maximum;
  const matched = maximum !== null && Math.round(allocated * 100) === Math.round(maximum * 100);
  const canApprove = view.status !== "unsupported" && view.questionRevision !== null && !stale && pending === null;
  const canDisable = view.guide?.enabled === true && view.guide.contentRevision !== "" && !stale && pending === null;

  const updateCriterion = (id: string, patch: Partial<GuideDraft["criteria"][number]>) => {
    setDraft((current) => ({ ...current, criteria: current.criteria.map((item) => item.id === id ? { ...item, ...patch } : item) }));
    setNotice(null);
  };

  const approve = async () => {
    const found = guideDraftProblems(view, draft);
    setProblems(found);
    if (found.length || !view.questionRevision || view.maximum === null) return;
    setPending("approve");
    if (fixture) {
      if (staleOnce) {
        setStaleOnce(false);
        setStale(true);
        setPending(null);
        return;
      }
      const guideRevision = "c".repeat(64);
      setView((current) => ({
        ...current,
        status: "configured",
        reason: null,
        guide: {
          enabled: true,
          criteria: draft.criteria.map((item) => ({
            id: item.id,
            partKey: item.partKey,
            text: item.text.trim(),
            marks: Number(item.marks),
            alternatives: item.alternatives.split("\n").map((line) => line.trim()).filter(Boolean),
          })),
          partialCreditRules: draft.partialCreditRules.trim(),
          units: draft.units.trim() || null,
          roundingRule: draft.roundingRule.trim() || null,
          questionRevision: view.questionRevision ?? "",
          contentRevision: guideRevision,
        },
      }));
      setBaseline(JSON.stringify(draft));
      setNotice("saved");
      setPending(null);
      return;
    }
    const result = await approveTheoryAutoGuideAction({
      questionId: view.questionId,
      maximum: view.maximum,
      partialCreditRules: draft.partialCreditRules,
      units: draft.units.trim() || null,
      roundingRule: draft.roundingRule.trim() || null,
      expectedQuestionRevision: view.questionRevision,
      expectedGuideRevision: view.guide?.contentRevision ?? null,
      criteria: draft.criteria.map((item) => ({
        id: item.id,
        partKey: item.partKey,
        text: item.text.trim(),
        marks: Number(item.marks),
        alternatives: item.alternatives.split("\n").map((line) => line.trim()).filter(Boolean),
      })),
    });
    setPending(null);
    if (!result.ok) {
      if (result.error === "stale") setStale(true);
      else setProblems([result.error]);
      return;
    }
    setView((current) => ({
      ...current,
      status: "configured",
      reason: null,
      questionRevision: result.questionRevision,
      guide: {
        enabled: true,
        criteria: draft.criteria.map((item) => ({
          id: item.id,
          partKey: item.partKey,
          text: item.text.trim(),
          marks: Number(item.marks),
          alternatives: item.alternatives.split("\n").map((line) => line.trim()).filter(Boolean),
        })),
        partialCreditRules: draft.partialCreditRules.trim(),
        units: draft.units.trim() || null,
        roundingRule: draft.roundingRule.trim() || null,
        questionRevision: result.questionRevision,
        contentRevision: result.guideRevision,
      },
    }));
    setBaseline(JSON.stringify(draft));
    setNotice("saved");
  };

  const disable = async () => {
    if (!view.guide?.contentRevision) return;
    setPending("disable");
    if (fixture) {
      setView((current) => ({ ...current, status: "renew", reason: "disabled", guide: current.guide ? { ...current.guide, enabled: false } : null }));
      setNotice("disabled");
      setPending(null);
      return;
    }
    const result = await disableTheoryAutoGuideAction(view.questionId, view.guide.contentRevision);
    setPending(null);
    if (!result.ok) {
      if (result.error === "stale") setStale(true);
      else setProblems([result.error]);
      return;
    }
    setView((current) => ({ ...current, status: "renew", reason: "disabled", guide: current.guide ? { ...current.guide, enabled: false, contentRevision: result.guideRevision } : null }));
    setNotice("disabled");
  };

  const reload = async () => {
    setPending("reload");
    if (fixture) {
      setStale(false);
      setNotice("reloaded");
      setPending(null);
      return;
    }
    const loaded = await loadTheoryAutoGuideAction(view.questionId);
    setPending(null);
    if (!loaded.ok) {
      setProblems([loaded.error]);
      return;
    }
    setDraft((current) => guideAfterReload(current, dirty, loaded.guide));
    setView(loaded.guide);
    if (!dirty) setBaseline(JSON.stringify(guideDraftFromView(loaded.guide)));
    setStale(false);
    setNotice("reloaded");
  };

  const reason = view.reason === "question_type" || view.reason === "papers_differ" || view.reason === "marks" || view.reason === "question_changed" || view.reason === "disabled"
    ? t(`reason.${view.reason}`)
    : null;

  return (
    <section className={styles.autoGuide} aria-labelledby={`auto-guide-${view.questionId}`} data-testid="theory-auto-guide" id={`auto-guide-${view.questionId}`}>
      {showProcessing && processing ? <TheoryAutoProcessingBanner status={processing} /> : null}
      <div className={styles.autoHead}>
        <h3 id={`auto-guide-${view.questionId}-title`} className={styles.autoTitle}>{t("title")}</h3>
        <p className={styles.autoStatus} data-status={view.status}>{t(`status.${view.status}`)}</p>
      </div>
      <p className={styles.subtle}>{t("guideStatusLabel")}: {t(`status.${view.status}`)}</p>
      <p className={styles.subtle}>{t("rollout")}</p>
      <p className={styles.note}>{t("futureOnly")}</p>
      {reason ? <p className={styles.note}>{reason}</p> : null}
      {view.allocations.length > 0 ? (
        <div>
          <p className={styles.markLabel}>{t("allocations")}</p>
          <ul className={styles.autoList}>
            {view.allocations.map((target) => (
              <li key={target.key || "whole"}>
                <span>{target.label ? t("partName", { label: target.label }) : t("wholeQuestion")}</span>
                <span>{t("marksValue", { marks: target.maximum })}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {view.status === "missing" && view.importedPoints.length > 0 ? (
        <div>
          <p className={styles.markLabel}>{t("importedTitle")}</p>
          <p className={styles.subtle}>{t("importedNote")}</p>
          <ul className={styles.autoList}>
            {view.importedPoints.map((point, index) => (
              <li key={`${point.partKey}-${index}`}><span>{point.text}</span>{point.marks !== null ? <span>{t("marksValue", { marks: point.marks })}</span> : null}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {view.status !== "unsupported" ? (
        <>
          <p className={styles.autoTotal} data-match={matched ? "true" : "false"}>{maximum === null ? t("noMaximum") : t("allocated", { allocated, maximum })}</p>
          <div className={styles.autoList}>
            {draft.criteria.map((item, index) => (
              <div key={item.id} className={styles.autoCriterion}>
                <div className={styles.autoFields}>
                  <label className={styles.markLabel} htmlFor={`auto-point-${item.id}`}>
                    {t("expectedPoint")} <span className={styles.requiredMark} aria-hidden="true">*</span>
                    <textarea id={`auto-point-${item.id}`} className={styles.comment} rows={2} required value={item.text} aria-invalid={problems.includes("criterion_text") || undefined} onChange={(event) => updateCriterion(item.id, { text: event.target.value })} />
                  </label>
                  <label className={styles.markLabel} htmlFor={`auto-marks-${item.id}`}>
                    {t("marks")} <span className={styles.requiredMark} aria-hidden="true">*</span>
                    <input id={`auto-marks-${item.id}`} className={styles.markInput} inputMode="decimal" required value={item.marks} aria-invalid={problems.includes("criterion_marks") || problems.includes("allocation_mismatch") || undefined} onChange={(event) => updateCriterion(item.id, { marks: event.target.value })} />
                  </label>
                </div>
                {view.allocations.length > 1 ? (
                  <label className={styles.markLabel} htmlFor={`auto-part-${item.id}`}>
                    {t("part")} <span className={styles.requiredMark} aria-hidden="true">*</span>
                    <select id={`auto-part-${item.id}`} className={styles.markInput} value={item.partKey} onChange={(event) => updateCriterion(item.id, { partKey: event.target.value })}>
                      {view.allocations.map((target) => <option key={target.key} value={target.key}>{target.label ?? target.key}</option>)}
                    </select>
                  </label>
                ) : null}
                <label className={styles.markLabel} htmlFor={`auto-alt-${item.id}`}>
                  {t("alternatives")} <span className={styles.subtle}>{t("optional")}</span>
                  <textarea id={`auto-alt-${item.id}`} className={styles.comment} rows={2} value={item.alternatives} aria-describedby={`auto-alt-hint-${item.id}`} onChange={(event) => updateCriterion(item.id, { alternatives: event.target.value })} />
                  <span id={`auto-alt-hint-${item.id}`} className={styles.subtle}>{t("alternativesHint")}</span>
                </label>
                {draft.criteria.length > 1 ? (
                  <button type="button" className={styles.subtle} onClick={() => setDraft((current) => ({ ...current, criteria: current.criteria.filter((row) => row.id !== item.id) }))}>{t("removeCriterion", { number: index + 1 })}</button>
                ) : null}
              </div>
            ))}
          </div>
          <button type="button" className={team.secondary} onClick={() => setDraft((current) => ({ ...current, criteria: [...current.criteria, { id: `c${current.criteria.length + 1}`, partKey: view.allocations[0]?.key ?? "", text: "", marks: "", alternatives: "" }] }))}>{t("addCriterion")}</button>
          <label className={styles.markLabel} htmlFor={`auto-rules-${view.questionId}`}>
            {t("partialCredit")} <span className={styles.requiredMark} aria-hidden="true">*</span>
            <textarea id={`auto-rules-${view.questionId}`} className={styles.comment} rows={2} required value={draft.partialCreditRules} aria-invalid={problems.includes("partial_credit_rules") || undefined} onChange={(event) => { setDraft((current) => ({ ...current, partialCreditRules: event.target.value })); setNotice(null); }} />
          </label>
          <div className={styles.autoFields}>
            <label className={styles.markLabel} htmlFor={`auto-units-${view.questionId}`}>
              {t("units")} <span className={styles.subtle}>{t("optional")}</span>
              <input id={`auto-units-${view.questionId}`} className={styles.markInput} value={draft.units} onChange={(event) => setDraft((current) => ({ ...current, units: event.target.value }))} />
            </label>
            <label className={styles.markLabel} htmlFor={`auto-rounding-${view.questionId}`}>
              {t("rounding")} <span className={styles.subtle}>{t("optional")}</span>
              <input id={`auto-rounding-${view.questionId}`} className={styles.markInput} value={draft.roundingRule} onChange={(event) => setDraft((current) => ({ ...current, roundingRule: event.target.value }))} />
            </label>
          </div>
          {problems.length > 0 ? <p className={styles.fieldError} role="alert">{problemMessage(t, problems[0] ?? "invalid")}</p> : null}
          {stale ? <p className={styles.fieldError} role="alert">{t("stale")}</p> : null}
          {notice ? <p className={styles.note} role="status">{t(notice === "saved" ? "saved" : notice === "disabled" ? "disabledSaved" : "reloaded")}</p> : null}
          <div className={styles.autoActions}>
            <button type="button" className={team.primary} disabled={!canApprove} onClick={() => void approve()}>{pending === "approve" ? t("approving") : t("approve")}</button>
            {view.guide?.enabled ? <button type="button" className={team.secondary} disabled={!canDisable} onClick={() => void disable()}>{pending === "disable" ? t("disabling") : t("disable")}</button> : null}
            {stale ? <button type="button" className={team.secondary} disabled={pending !== null} onClick={() => void reload()}>{pending === "reload" ? t("reloading") : t("reload")}</button> : null}
          </div>
          {view.guide?.enabled ? <p className={styles.subtle}>{t("disableNote")}</p> : null}
        </>
      ) : null}
    </section>
  );
}
