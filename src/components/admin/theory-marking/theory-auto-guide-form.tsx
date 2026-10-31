"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

import {
  approveTheoryAutoGuideAction,
  disableTheoryAutoGuideAction,
  enableTheoryAutoFromBankAction,
  loadTheoryAutoGuideAction,
  upgradeTheoryAutoPolicyToV2Action,
} from "@/lib/admin/theory-auto-guide-actions";
import {
  allocatedCents,
  canEnableFromBank,
  guideAfterReload,
  guideDraftFromView,
  guideDraftProblems,
  type GuideDraft,
  type TheoryAutoGuideView,
} from "@/lib/admin/theory-auto-guide";
import {
  THEORY_AUTO_DEFAULT_POLICY_ID,
  THEORY_AUTO_DEFAULT_POLICY_ID_V1,
  THEORY_AUTO_DEFAULT_POLICY_VERSION,
} from "@/lib/ai/theory-assessment/auto-guide";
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
    case "reference_answer":
      return t("errors.reference_answer");
    case "answer_not_approved":
      return t("errors.answer_not_approved");
    case "missing_reference_answer":
      return t("errors.missing_reference_answer");
    case "structured_points_required":
      return t("errors.structured_points_required");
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
  const [notice, setNotice] = useState<"saved" | "disabled" | "reloaded" | "enabled" | "upgraded" | null>(null);
  const [stale, setStale] = useState(false);
  const [pending, setPending] = useState<"approve" | "disable" | "reload" | "enable" | "upgrade" | null>(null);
  const [staleOnce, setStaleOnce] = useState(fixtureStale);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const dirty = JSON.stringify(draft) !== baseline;
  const allocated = allocatedCents(draft) / 100;
  const maximum = view.maximum;
  const matched = maximum !== null && Math.round(allocated * 100) === Math.round(maximum * 100);
  const canApprove = view.status !== "unsupported" && view.questionRevision !== null && !stale && pending === null;
  const canDisable = view.guide?.enabled === true && view.guide.contentRevision !== "" && !stale && pending === null;
  const bankReady = canEnableFromBank(view.setupPreview) && view.questionRevision !== null && !stale && pending === null;
  const preview = view.setupPreview;

  const updateCriterion = (id: string, patch: Partial<GuideDraft["criteria"][number]>) => {
    setDraft((current) => ({ ...current, criteria: current.criteria.map((item) => item.id === id ? { ...item, ...patch } : item) }));
    setNotice(null);
  };

  const applyEnabledGuide = (
    guideRevision: string,
    questionRevision: string,
    markingMode: "criteria" | "reference",
    policyId: string = THEORY_AUTO_DEFAULT_POLICY_ID,
    policyVersion: number = THEORY_AUTO_DEFAULT_POLICY_VERSION,
  ) => {
    setView((current) => ({
      ...current,
      status: "configured",
      reason: null,
      questionRevision,
      guide: {
        enabled: true,
        criteria: markingMode === "criteria"
          ? draft.criteria.map((item) => ({
              id: item.id,
              partKey: item.partKey,
              text: item.text.trim(),
              marks: Number(item.marks),
              alternatives: item.alternatives.split("\n").map((line) => line.trim()).filter(Boolean),
            }))
          : [],
        partialCreditRules: draft.partialCreditRules.trim(),
        units: draft.units.trim() || null,
        roundingRule: draft.roundingRule.trim() || null,
        questionRevision,
        contentRevision: guideRevision,
        markingMode,
        referenceAnswer: current.setupPreview?.referencePreview ?? current.guide?.referenceAnswer ?? null,
        policyId,
        policyVersion,
      },
      setupPreview: current.setupPreview
        ? {
            ...current.setupPreview,
            status: "configured",
            guideEnabled: true,
            guideRevision,
            markingMode,
            policyId,
            policyVersion,
          }
        : current.setupPreview,
    }));
  };

  const needsPolicyUpgrade =
    view.guide?.enabled === true
    && (view.guide.policyId === THEORY_AUTO_DEFAULT_POLICY_ID_V1 || view.guide.policyVersion < THEORY_AUTO_DEFAULT_POLICY_VERSION);

  const enableFromBank = async () => {
    if (!view.questionRevision) return;
    setPending("enable");
    setProblems([]);
    if (fixture) {
      applyEnabledGuide("e".repeat(64), view.questionRevision, preview?.proposedMode ?? "criteria");
      setNotice("enabled");
      setPending(null);
      return;
    }
    const result = await enableTheoryAutoFromBankAction({
      questionId: view.questionId,
      expectedQuestionRevision: view.questionRevision,
      customPartialCreditRules: draft.partialCreditRules.trim() || null,
      units: draft.units.trim() || null,
      roundingRule: draft.roundingRule.trim() || null,
    });
    setPending(null);
    if (!result.ok) {
      if (result.error === "stale") setStale(true);
      else setProblems([result.error]);
      return;
    }
    const loaded = await loadTheoryAutoGuideAction(view.questionId);
    if (loaded.ok) {
      setView(loaded.guide);
      if (!dirty) setBaseline(JSON.stringify(guideDraftFromView(loaded.guide)));
    } else {
      applyEnabledGuide(result.guideRevision, result.questionRevision, result.markingMode === "reference" ? "reference" : "criteria");
    }
    setNotice("enabled");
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
      applyEnabledGuide(guideRevision, view.questionRevision, "criteria");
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
    applyEnabledGuide(result.guideRevision, result.questionRevision, "criteria");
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

  const upgradePolicy = async () => {
    setPending("upgrade");
    setProblems([]);
    if (fixture) {
      setView((current) => ({
        ...current,
        guide: current.guide
          ? { ...current.guide, policyId: THEORY_AUTO_DEFAULT_POLICY_ID, policyVersion: THEORY_AUTO_DEFAULT_POLICY_VERSION }
          : null,
        setupPreview: current.setupPreview
          ? { ...current.setupPreview, policyId: THEORY_AUTO_DEFAULT_POLICY_ID, policyVersion: THEORY_AUTO_DEFAULT_POLICY_VERSION }
          : current.setupPreview,
      }));
      setNotice("upgraded");
      setPending(null);
      return;
    }
    const result = await upgradeTheoryAutoPolicyToV2Action(view.questionId);
    setPending(null);
    if (!result.ok) {
      setProblems([result.error]);
      return;
    }
    setView((current) => ({
      ...current,
      guide: current.guide
        ? { ...current.guide, policyId: result.policyId, policyVersion: result.policyVersion }
        : null,
      setupPreview: current.setupPreview
        ? { ...current.setupPreview, policyId: result.policyId, policyVersion: result.policyVersion }
        : current.setupPreview,
    }));
    setNotice("upgraded");
  };

  const reason = view.reason === "question_type" || view.reason === "papers_differ" || view.reason === "marks" || view.reason === "question_changed" || view.reason === "disabled"
    ? t(`reason.${view.reason}`)
    : null;
  const setupIssues = preview?.setupIssues ?? [];

  return (
    <section className={styles.autoGuide} aria-labelledby={`auto-guide-${view.questionId}`} data-testid="theory-auto-guide" id={`auto-guide-${view.questionId}`}>
      {showProcessing && processing ? <TheoryAutoProcessingBanner status={processing} setupRequired={view.status !== "configured"} /> : null}
      <div className={styles.autoHead}>
        <h3 id={`auto-guide-${view.questionId}-title`} className={styles.autoTitle}>{t("title")}</h3>
        <p className={styles.autoStatus} data-status={view.status}>{t(`status.${view.status}`)}</p>
      </div>
      {view.guide?.enabled ? (
        <p className={styles.subtle}>
          {t("modeLabel")}: {t(`mode.${view.guide.markingMode}`)}
        </p>
      ) : preview?.proposedMode ? (
        <p className={styles.subtle}>
          {t("modeLabel")}: {t(`mode.${preview.proposedMode}`)}
        </p>
      ) : null}
      {preview?.referencePreview ? (
        <div className={styles.enableCard}>
          <p className={styles.markLabel}>{t("referencePreview")}</p>
          <p className={styles.referenceExcerpt}>{preview.referencePreview}</p>
          {preview.maximum != null ? <p className={styles.subtle}>{t("marksValue", { marks: preview.maximum })}</p> : null}
        </div>
      ) : null}
      {view.referenceReviews.length > 0 ? (
        <div className={styles.referenceReview}>
          <button
            type="button"
            className={team.ghost}
            aria-expanded={reviewOpen}
            onClick={() => setReviewOpen((value) => !value)}
          >
            {reviewOpen ? t("hideReferenceReview") : t("reviewReference")}
          </button>
          {reviewOpen ? (
            <ul className={styles.referenceReviewList}>
              {view.referenceReviews.map((item) => (
                <li key={item.suggestionId} className={styles.enableCard}>
                  <p className={styles.autoStatus} data-status={item.approvalStatus === "approved" ? "configured" : "renew"}>
                    {item.approvalStatus === "approved" ? t("referenceApproved") : t("referenceUnapproved")}
                  </p>
                  {item.partId ? <p className={styles.subtle}>{t("referencePartLinked")}</p> : <p className={styles.subtle}>{t("referenceWholeQuestion")}</p>}
                  {item.plainText ? (
                    <p className={styles.referenceExcerpt}>{item.plainText}</p>
                  ) : (
                    <p className={styles.note}>{t("referenceEmptyExtract")}</p>
                  )}
                  {item.approvalStatus === "unapproved" ? (
                    <p className={styles.note}>{t("referenceNeedsExplicitApproval")}</p>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {reason ? <p className={styles.note}>{reason}</p> : null}
      {setupIssues.length > 0 && view.status !== "configured" ? (
        <ul className={styles.setupIssues}>
          {setupIssues.map((issue) => (
            <li key={issue}>{problemMessage(t, issue)}</li>
          ))}
        </ul>
      ) : null}

      {view.status !== "unsupported" && view.status !== "configured" ? (
        <div className={styles.autoActions}>
          <button type="button" className={team.primary} disabled={!bankReady} onClick={() => void enableFromBank()}>
            {pending === "enable" ? t("enabling") : t("enable")}
          </button>
          <button type="button" className={team.ghost} onClick={() => setShowAdvanced((value) => !value)}>
            {showAdvanced ? t("hideAdvanced") : t("showAdvanced")}
          </button>
        </div>
      ) : null}

      {view.status === "configured" && view.guide?.enabled ? (
        <div className={styles.autoActions}>
          <button type="button" className={team.secondary} disabled={!canDisable} onClick={() => void disable()}>
            {pending === "disable" ? t("disabling") : t("disable")}
          </button>
          {needsPolicyUpgrade ? (
            <button type="button" className={team.primary} disabled={pending !== null} onClick={() => void upgradePolicy()} data-testid="theory-auto-upgrade-policy">
              {pending === "upgrade" ? t("upgradingPolicy") : t("upgradePolicy")}
            </button>
          ) : null}
          <button type="button" className={team.ghost} onClick={() => setShowAdvanced((value) => !value)}>
            {showAdvanced ? t("hideAdvanced") : t("showAdvancedOverride")}
          </button>
        </div>
      ) : null}
      {view.guide?.enabled ? (
        <p className={styles.subtle} data-testid="theory-auto-policy-label">
          {t("policyLabel")}: {t(view.guide.policyId === THEORY_AUTO_DEFAULT_POLICY_ID_V1 ? "policy.v1" : "policy.v2")}
        </p>
      ) : null}
      {needsPolicyUpgrade ? <p className={styles.note}>{t("upgradePolicyNote")}</p> : null}

      {(showAdvanced || view.status === "configured") && view.status !== "unsupported" ? (
        <details className={styles.advancedBlock} open={advancedOpen || showAdvanced} onToggle={(event) => setAdvancedOpen((event.target as HTMLDetailsElement).open)}>
          <summary className={styles.advancedSummary}>{t("advancedTitle")}</summary>
          <p className={styles.subtle}>{t("advancedLede")}</p>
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
          <details className={styles.advancedBlock}>
            <summary className={styles.advancedSummary}>{t("optionalMarkingOptions")}</summary>
            <label className={styles.markLabel} htmlFor={`auto-rules-${view.questionId}`}>
              {t("partialCredit")} <span className={styles.subtle}>{t("optionalDefaultPolicy")}</span>
              <textarea id={`auto-rules-${view.questionId}`} className={styles.comment} rows={2} value={draft.partialCreditRules} aria-invalid={problems.includes("partial_credit_rules") || undefined} onChange={(event) => { setDraft((current) => ({ ...current, partialCreditRules: event.target.value })); setNotice(null); }} />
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
          </details>
          <div className={styles.autoActions}>
            <button type="button" className={team.primary} disabled={!canApprove} onClick={() => void approve()}>{pending === "approve" ? t("approving") : t("approve")}</button>
          </div>
        </details>
      ) : null}

      {problems.length > 0 ? <p className={styles.fieldError} role="alert">{problemMessage(t, problems[0] ?? "invalid")}</p> : null}
      {stale ? <p className={styles.fieldError} role="alert">{t("stale")}</p> : null}
      {notice ? (
        <p className={styles.note} role="status">
          {notice === "saved"
            ? t("saved")
            : notice === "disabled"
              ? t("disabledSaved")
              : notice === "enabled"
                ? t("enabledSaved")
                : notice === "upgraded"
                  ? t("upgradedSaved")
                  : t("reloaded")}
        </p>
      ) : null}
      {stale ? <button type="button" className={team.secondary} disabled={pending !== null} onClick={() => void reload()}>{pending === "reload" ? t("reloading") : t("reload")}</button> : null}
      {view.guide?.enabled ? <p className={styles.subtle}>{t("disableNote")}</p> : null}
    </section>
  );
}
