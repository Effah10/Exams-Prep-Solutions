"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import common from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/content/exam-paper.module.css";
import {
  listMarkingSchemeTemplatesAction,
  readPaperMarkingSchemeAction,
  saveMarkingSchemeTemplateAction,
  savePaperMarkingSchemeAction,
  setExamPaperAiTheoryMarkingAction,
  type MarkingSchemeTemplateRow,
} from "@/lib/content/marking-scheme-actions";
import {
  calculatePracticeWeightsFromPaperTotal,
  emptyMarkingSchemeRules,
  ensureMixedWeightComponents,
  legacySchemeDraft,
  seedMixedSectionSelection,
  summarizeMixedSelection,
  weightFieldIssues,
  type PaperMarkingScheme,
  type PaperMarkingSchemeRules,
  type SchemeComponent,
  type SelectionMode,
} from "@/lib/content/marking-scheme";
import { cn } from "@/utils/cn";

type Member = { questionId: string; sourceNumber: number | null; marks: number | null; questionType: string };

function displayConflicts(conflicts: string[]) {
  return conflicts.filter((item) => item !== "no_verified_weighting");
}

function formatPercentDisplay(value: number) {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

export function ExamPaperMarkingSchemePanel({
  paperId,
  subjectId,
  paperType,
  instructions,
  questionSelectionRule,
  questionSelectionConfig,
  members,
  readOnly,
  aiTheoryMarking: initialAiTheoryMarking = false,
}: {
  paperId: string;
  subjectId: string;
  paperType: string;
  instructions: string | null;
  questionSelectionRule: string | null;
  questionSelectionConfig: {
    count?: number | null;
    requiredQuestionIds?: string[];
    additionalCount?: number | null;
  } | null;
  members: Member[];
  readOnly: boolean;
  aiTheoryMarking?: boolean;
}) {
  const t = useTranslations("admin.examPapers.markingScheme");
  const [scheme, setScheme] = useState<PaperMarkingScheme | null>(null);
  const [rules, setRules] = useState<PaperMarkingSchemeRules>(() => emptyMarkingSchemeRules());
  const [theoryModeOverride, setTheoryModeOverride] = useState<"all" | "choose" | null>(null);
  const [source, setSource] = useState("practice");
  const [verified, setVerified] = useState(false);
  const [label, setLabel] = useState("Paper marking scheme");
  const [conflicts, setConflicts] = useState<string[]>([]);
  const [templates, setTemplates] = useState<MarkingSchemeTemplateRow[]>([]);
  const [templateName, setTemplateName] = useState("");
  const [syllabusVersion, setSyllabusVersion] = useState("");
  const [showOptional, setShowOptional] = useState(false);
  const [paperTotal, setPaperTotal] = useState<number | "">("");
  const [calcNotice, setCalcNotice] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [aiTheoryMarking, setAiTheoryMarking] = useState(initialAiTheoryMarking);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const [savedAiTheoryMarking, setSavedAiTheoryMarking] = useState(initialAiTheoryMarking);
  if (savedAiTheoryMarking !== initialAiTheoryMarking) {
    setSavedAiTheoryMarking(initialAiTheoryMarking);
    setAiTheoryMarking(initialAiTheoryMarking);
  }

  const paperQuestionIds = members.map((m) => m.questionId);
  const isMixed = paperType === "mixed" || (members.some((m) => m.questionType === "objective") && members.some((m) => m.questionType === "theory"));
  const objectiveMembers = members.filter((m) => m.questionType === "objective");
  const weighted = rules.weighting.mode === "components";
  const weightComponents = weighted
    ? isMixed
      ? ensureMixedWeightComponents(rules.weighting.components)
      : rules.weighting.components
    : [];
  const weightTotal = weightComponents.reduce((sum, row) => sum + (Number(row.weightPercent) || 0), 0);
  const visibleConflicts = displayConflicts(conflicts);

  const selectionSummary = useMemo(
    () => summarizeMixedSelection(rules, members),
    [rules, members],
  );

  const summary = useMemo(() => {
    if (isMixed && selectionSummary.plain) {
      const marks =
        rules.defaultMarksPerQuestion != null
          ? t("summary.defaultMarks", { marks: rules.defaultMarksPerQuestion })
          : t("summary.marksPerQuestion");
      const percent = weighted
        ? t("summary.weighted", { total: formatPercentDisplay(weightTotal) })
        : t("summary.rawMarks");
      return `${selectionSummary.plain} ${marks} ${percent}`.trim();
    }
    const selection =
      rules.selection.mode === "answer_all"
        ? t("summary.answerAll", { count: members.length })
        : rules.selection.mode === "answer_any"
          ? t("summary.answerAny", { count: rules.selection.count ?? 0, total: members.length })
          : rules.selection.mode === "required_plus_any"
            ? t("summary.requiredPlus", {
                required: (rules.selection.requiredQuestionIds ?? []).length,
                additional: rules.selection.additionalCount ?? 0,
              })
            : t("summary.sections", { count: (rules.selection.sections ?? []).length });
    const marks =
      rules.defaultMarksPerQuestion != null
        ? t("summary.defaultMarks", { marks: rules.defaultMarksPerQuestion })
        : t("summary.marksPerQuestion");
    const percent = weighted
      ? t("summary.weighted", { total: formatPercentDisplay(weightTotal) })
      : t("summary.rawMarks");
    return t("summary.line", { selection, marks, percent });
  }, [isMixed, members.length, rules, selectionSummary.plain, t, weightTotal, weighted]);

  useEffect(() => {
    startTransition(async () => {
      const [current, templateList] = await Promise.all([
        readPaperMarkingSchemeAction(paperId),
        listMarkingSchemeTemplatesAction({ subjectId, paperType }),
      ]);
      if ("error" in current) {
        setError(t("errors.loadFailed"));
        return;
      }
      if (current.scheme) {
        setTheoryModeOverride(null);
        setScheme(current.scheme);
        let nextRules = current.scheme.rules;
        if (
          isMixed &&
          nextRules.selection.mode !== "sections" &&
          (nextRules.selection.mode === "answer_any" || nextRules.selection.mode === "answer_all")
        ) {
          const seeded = seedMixedSectionSelection(members, {
            theoryPick: nextRules.selection.count ?? null,
            theoryRequiredIds: nextRules.selection.requiredQuestionIds ?? [],
            theoryAdditional: nextRules.selection.additionalCount ?? null,
            legacyMode: nextRules.selection.mode,
          });
          nextRules = { ...nextRules, selection: seeded.selection };
          setConflicts(displayConflicts([...current.scheme.conflicts, ...seeded.conflicts]));
        } else {
          setConflicts(displayConflicts(current.scheme.conflicts));
        }
        if (nextRules.weighting.mode === "components" && isMixed) {
          nextRules = {
            ...nextRules,
            weighting: { mode: "components", components: ensureMixedWeightComponents(nextRules.weighting.components) },
          };
        }
        setRules(nextRules);
        setSource(current.scheme.source);
        setVerified(current.scheme.verified);
        setLabel(current.scheme.label);
      } else {
        const seeded = legacySchemeDraft({
          questionSelectionRule,
          questionSelectionConfig,
          instructions,
          members,
        });
        setRules({
          ...seeded.rules,
          weighting: { mode: "unweighted", components: [] },
        });
        setSource(seeded.source);
        setVerified(false);
        setConflicts(displayConflicts(seeded.conflicts));
      }
      if ("ok" in templateList) setTemplates(templateList.templates);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once per paper
  }, [paperId, subjectId, paperType]);

  const save = (approve: boolean) => {
    setError(null);
    setNotice(null);
    setCalcNotice(null);
    const toSave =
      isMixed && rules.weighting.mode === "components"
        ? { ...rules, weighting: { mode: "components" as const, components: ensureMixedWeightComponents(rules.weighting.components) } }
        : rules;
    const inline = toSave.weighting.mode === "components" ? weightFieldIssues(toSave.weighting.components) : {};
    setFieldErrors(inline);
    startTransition(async () => {
      const result = await savePaperMarkingSchemeAction({
        paperId,
        rules: toSave,
        source,
        label,
        verified: source === "practice" ? false : verified,
        conflicts: displayConflicts(conflicts),
        approve,
        paperQuestionIds,
      });
      if ("error" in result) {
        if (result.error === "validation") {
          const issues = result.issues ?? [];
          setError(
            t("errors.validation", {
              issues: issues
                .map((issue) => {
                  try {
                    return t(`errors.codes.${issue}` as "errors.validation");
                  } catch {
                    return issue;
                  }
                })
                .join(", "),
            }),
          );
          return;
        }
        setError(t(`errors.${result.error}`));
        return;
      }
      setRules(toSave);
      setScheme({
        id: result.id,
        version: result.version,
        status: result.status as "draft" | "approved",
        source: source as PaperMarkingScheme["source"],
        verified: source === "practice" ? false : verified,
        label,
        conflicts: displayConflicts(conflicts),
        rules: toSave,
        templateId: null,
        approvedAt: approve ? new Date().toISOString() : null,
      });
      setNotice(approve ? t("approvedNotice") : t("savedNotice"));
    });
  };

  const applyTemplate = (templateId: string) => {
    const template = templates.find((row) => row.id === templateId);
    if (!template) return;
    setTheoryModeOverride(null);
    setRules(template.rules);
    setSource(template.source);
    setVerified(template.verified);
    setLabel(template.name);
    setConflicts(displayConflicts(template.conflicts));
    setNotice(t("templateApplied"));
  };

  const saveAsTemplate = () => {
    if (!templateName.trim()) {
      setError(t("errors.templateName"));
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await saveMarkingSchemeTemplateAction({
        subjectId,
        paperType,
        name: templateName.trim(),
        rules,
        source: source === "practice" ? "practice" : source,
        syllabusVersion: syllabusVersion.trim() || null,
        verified: source === "practice" ? false : verified,
        conflicts: displayConflicts(conflicts),
      });
      if ("error" in result) {
        setError(t(`errors.${result.error}`));
        return;
      }
      setNotice(t("templateSaved"));
      const refreshed = await listMarkingSchemeTemplatesAction({ subjectId, paperType });
      if ("ok" in refreshed) setTemplates(refreshed.templates);
    });
  };

  const setMode = (mode: SelectionMode) => {
    if (isMixed && mode === "sections") {
      const seeded = seedMixedSectionSelection(members, { legacyMode: "sections" });
      setRules((current) => ({ ...current, selection: seeded.selection }));
      setConflicts((current) => displayConflicts([...current, ...seeded.conflicts]));
      return;
    }
    setRules((current) => ({
      ...current,
      selection: { ...current.selection, mode },
    }));
  };

  const setPercentageMode = (mode: "unweighted" | "components") => {
    setRules((current) => {
      if (mode === "unweighted") {
        return {
          ...current,
          weighting: { mode: "unweighted", components: [] },
        };
      }
      const components = isMixed
        ? ensureMixedWeightComponents(current.weighting.components)
        : current.weighting.components.length > 0
          ? current.weighting.components
          : [
              { key: "objective", label: "Objective", weightPercent: 0, questionKinds: ["objective" as const] },
              { key: "theory", label: "Theory", weightPercent: 0, questionKinds: ["theory" as const] },
            ];
      return {
        ...current,
        weighting: { mode: "components", components },
      };
    });
    setFieldErrors({});
  };

  const setMixedWeight = (key: "objective" | "theory", percent: number) => {
    setRules((current) => {
      const base = ensureMixedWeightComponents(current.weighting.components);
      const next = base.map((row) => (row.key === key ? { ...row, weightPercent: percent } : row));
      return { ...current, weighting: { mode: "components", components: next } };
    });
    setFieldErrors({});
    setCalcNotice(null);
  };

  const updateTheoryPick = (pick: number) => {
    setRules((current) => {
      const sections = [...(current.selection.sections ?? [])];
      const index = sections.findIndex((s) => s.key === "theory" || /theory/i.test(s.label));
      if (index < 0) return current;
      const section = sections[index]!;
      sections[index] = { ...section, pick: Math.min(Math.max(1, pick), section.questionIds.length) };
      return { ...current, selection: { ...current.selection, mode: "sections", sections } };
    });
  };

  const calculateFromTotal = () => {
    const calc = calculatePracticeWeightsFromPaperTotal({
      members,
      rules,
      paperTotal: paperTotal === "" ? null : Number(paperTotal),
    });
    setSource("practice");
    setVerified(false);
    setRules((current) => ({
      ...current,
      weighting: { mode: "components", components: calc.components },
    }));
    setPaperTotal(calc.paperTotal);
    setFieldErrors({});
    if (calc.issues.includes("objective_exceeds_paper_total")) {
      setCalcNotice(t("calculate.objectiveExceeds", { objective: calc.objectiveRaw, total: calc.paperTotal }));
    } else if (calc.issues.includes("paper_total_invalid")) {
      setCalcNotice(t("calculate.totalInvalid"));
    } else {
      setCalcNotice(
        t("calculate.live", {
          objectiveRaw: calc.objectiveRaw,
          theoryRaw: calc.theoryRaw,
          total: calc.paperTotal,
          objectivePercent: formatPercentDisplay(calc.objectivePercent),
          theoryPercent: formatPercentDisplay(calc.theoryPercent),
        }),
      );
    }
  };

  const theorySection = rules.selection.sections?.find((s) => s.key === "theory" || /theory/i.test(s.label));
  const theoryMode = theoryModeOverride ?? (theorySection && theorySection.pick < theorySection.questionIds.length ? "choose" : "all");
  const objectiveSection = rules.selection.sections?.find((s) => s.key === "objective" || /objective/i.test(s.label));

  return (
    <section className={styles.panel} aria-labelledby="marking-scheme-title" data-testid="paper-marking-scheme">
      <div className={styles.panelHead}>
        <div>
          <h2 id="marking-scheme-title">{t("title")}</h2>
          <p className={styles.meta}>{t("ledeShort")}</p>
        </div>
      </div>

      {scheme ? (
        <p className={styles.memberMeta} data-testid="marking-scheme-status">
          <span>{t("version", { version: scheme.version })}</span>
          <span>{t(`status.${scheme.status}`)}</span>
          <span>{t(`sources.${scheme.source}`)}</span>
          {scheme.verified ? <span>{t("verified")}</span> : <span>{t("unverified")}</span>}
        </p>
      ) : null}

      {!verified || source === "practice" ? (
        <p className={styles.filterNotice} role="status" data-testid="practice-scheme-banner">
          {t("practiceBanner")}
        </p>
      ) : null}

      {visibleConflicts.length ? (
        <p className={styles.error} role="alert">
          {t("conflicts", {
            list: visibleConflicts
              .map((item) => {
                try {
                  return t(`conflictCodes.${item}` as "conflicts");
                } catch {
                  return item;
                }
              })
              .join(", "),
          })}
        </p>
      ) : null}

      <div className={styles.schemeSections}>
        <fieldset className={styles.schemeBlock}>
          <legend className={styles.schemeQuestion}>{t("questions.which")}</legend>
          {isMixed ? (
            <div className={styles.wide} data-testid="mixed-selection-sections">
              <p className={styles.hint}>{t("mixedSelectionHint")}</p>
              <div className={styles.mixedSelectionObjective}>
                <label className={common.label}>
                  {t("sections.objective")}
                  <input
                    className={common.input}
                    value={t("sections.answerAll", { count: objectiveSection?.questionIds.length ?? objectiveMembers.length })}
                    disabled
                    readOnly
                  />
                </label>
              </div>
              <div className={styles.mixedTheoryControls} data-count-visible={theoryMode === "choose"}>
                <label className={common.label}>
                  {t("sections.theoryMode")}
                  <select
                    className={common.input}
                    disabled={readOnly || pending || !theorySection}
                    value={theoryMode}
                    onChange={(e) => {
                      if (!theorySection) return;
                      const mode = e.target.value === "all" ? "all" : "choose";
                      setTheoryModeOverride(mode);
                      updateTheoryPick(mode === "all" ? theorySection.questionIds.length : 1);
                    }}
                  >
                    <option value="all">{t("sections.theoryAll")}</option>
                    <option value="choose">{t("sections.theoryChoose")}</option>
                  </select>
                </label>
                {theorySection && theoryMode === "choose" ? (
                  <label className={common.label}>
                    {t("sections.theoryCount")}
                    <select
                      className={common.input}
                      value={theorySection.pick}
                      disabled={readOnly || pending}
                      onChange={(e) => updateTheoryPick(Number(e.target.value))}
                    >
                      {theorySection.questionIds.map((id, index) => (
                        <option key={id} value={index + 1}>{index + 1}</option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </div>
              <p className={styles.hint} data-testid="mixed-selection-plain">
                {objectiveSection && theorySection && rules.selection.sections?.length === 2 &&
                objectiveSection.pick === objectiveMembers.length
                  ? t("sections.mixedSummary", {
                      objective: objectiveMembers.length,
                      theory: theorySection.pick,
                      total: theorySection.questionIds.length,
                    })
                  : selectionSummary.plain}
              </p>
            </div>
          ) : (
            <>
              <div className={styles.schemeRadios}>
                {(["answer_all", "answer_any", "required_plus_any", "sections"] as SelectionMode[]).map((mode) => (
                  <label key={mode} className={styles.schemeRadio}>
                    <input
                      type="radio"
                      name="selection-mode"
                      checked={rules.selection.mode === mode}
                      disabled={readOnly || pending}
                      onChange={() => setMode(mode)}
                    />
                    <span>{t(`modes.${mode}`)}</span>
                  </label>
                ))}
              </div>
              {rules.selection.mode === "answer_any" ? (
                <label className={common.label}>
                  {t("fields.count")}
                  <input
                    className={common.input}
                    type="number"
                    min={1}
                    value={rules.selection.count ?? ""}
                    disabled={readOnly || pending}
                    onChange={(e) =>
                      setRules((current) => ({
                        ...current,
                        selection: { ...current.selection, count: Number(e.target.value) || null },
                      }))
                    }
                  />
                </label>
              ) : null}
              {rules.selection.mode === "required_plus_any" ? (
                <>
                  <label className={common.label}>
                    {t("fields.additional")}
                    <input
                      className={common.input}
                      type="number"
                      min={0}
                      value={rules.selection.additionalCount ?? ""}
                      disabled={readOnly || pending}
                      onChange={(e) =>
                        setRules((current) => ({
                          ...current,
                          selection: { ...current.selection, additionalCount: Number(e.target.value) || 0 },
                        }))
                      }
                    />
                  </label>
                  <p className={styles.hint}>{t("requiredHint")}</p>
                  <div className={styles.reviewActions}>
                    {members.map((member) => {
                      const checked = (rules.selection.requiredQuestionIds ?? []).includes(member.questionId);
                      return (
                        <label key={member.questionId} className={styles.memberMeta}>
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={readOnly || pending}
                            onChange={() =>
                              setRules((current) => {
                                const ids = new Set(current.selection.requiredQuestionIds ?? []);
                                if (ids.has(member.questionId)) ids.delete(member.questionId);
                                else ids.add(member.questionId);
                                return {
                                  ...current,
                                  selection: { ...current.selection, requiredQuestionIds: [...ids] },
                                };
                              })
                            }
                          />
                          Q{member.sourceNumber ?? "?"}
                        </label>
                      );
                    })}
                  </div>
                </>
              ) : null}
            </>
          )}
        </fieldset>

        <fieldset className={styles.schemeBlock}>
          <legend className={styles.schemeQuestion}>{t("questions.marks")}</legend>
          <label className={common.label}>
            {t("fields.defaultMarks")}
            <input
              className={common.input}
              type="number"
              min={0}
              step={0.25}
              value={rules.defaultMarksPerQuestion ?? ""}
              disabled={readOnly || pending}
              onChange={(e) =>
                setRules((current) => ({
                  ...current,
                  defaultMarksPerQuestion: e.target.value === "" ? null : Number(e.target.value) || null,
                }))
              }
            />
          </label>
          <p className={styles.hint}>{t("marksHint")}</p>
        </fieldset>

        <fieldset className={styles.schemeBlock}>
          <legend className={styles.schemeQuestion}>{t("questions.percent")}</legend>
          <div className={styles.schemeRadios}>
            <label className={styles.schemeRadio}>
              <input
                type="radio"
                name="percentage-mode"
                checked={!weighted}
                disabled={readOnly || pending}
                onChange={() => setPercentageMode("unweighted")}
              />
              <span>{t("percentageModes.raw")}</span>
            </label>
            <label className={styles.schemeRadio}>
              <input
                type="radio"
                name="percentage-mode"
                checked={weighted}
                disabled={readOnly || pending}
                onChange={() => setPercentageMode("components")}
              />
              <span>{t("percentageModes.weighted")}</span>
            </label>
          </div>
          {!weighted ? <p className={styles.hint}>{t("rawMarksHint")}</p> : null}
          {weighted ? (
            <>
              <p className={styles.hint}>{t("weightsHint")}</p>
              {isMixed ? (
                <div className={styles.wide} data-testid="mixed-weight-rows">
                  {(["objective", "theory"] as const).map((key) => {
                    const row = weightComponents.find((c) => c.key === key)!;
                    const errors = fieldErrors[key] ?? [];
                    return (
                      <div key={key} className={styles.markingPointRow}>
                        <label className={common.label}>
                          {t(`kinds.${key}`)}
                          <input
                            className={common.input}
                            type="number"
                            min={0}
                            max={100}
                            step={1}
                            value={formatPercentDisplay(row.weightPercent)}
                            disabled={readOnly || pending}
                            aria-invalid={errors.length > 0}
                            aria-describedby={errors.length ? `weight-error-${key}` : undefined}
                            onChange={(e) => setMixedWeight(key, Number(e.target.value) || 0)}
                            onBlur={(e) => setMixedWeight(key, Number(e.target.value) || 0)}
                          />
                          <span className={styles.hint}>%</span>
                        </label>
                        {errors.length ? (
                          <p id={`weight-error-${key}`} className={styles.error} role="alert">
                            {errors.map((code) => t(`errors.codes.${code}` as "errors.validation")).join(" ")}
                          </p>
                        ) : null}
                      </div>
                    );
                  })}
                  <div className={styles.reviewActions}>
                    <label className={common.label}>
                      {t("fields.paperTotal")}
                      <input
                        className={common.input}
                        type="number"
                        min={1}
                        step={1}
                        value={paperTotal}
                        disabled={readOnly || pending}
                        onChange={(e) => setPaperTotal(e.target.value === "" ? "" : Number(e.target.value) || "")}
                      />
                    </label>
                    {!readOnly ? (
                      <button
                        type="button"
                        className={cn(styles.btn, styles.btnSecondary)}
                        disabled={pending}
                        onClick={calculateFromTotal}
                        data-testid="calculate-from-paper-total"
                      >
                        {t("calculate.button")}
                      </button>
                    ) : null}
                  </div>
                  <p className={styles.hint}>{t("calculate.notWaec")}</p>
                  {calcNotice ? (
                    <p className={styles.filterNotice} role="status" data-testid="calculate-live">
                      {calcNotice}
                    </p>
                  ) : null}
                </div>
              ) : (
                weightComponents.map((component, index) => (
                  <div key={component.key || index} className={styles.markingPointRow}>
                    <label className={common.label}>
                      {t("fields.componentLabel")}
                      <input
                        className={common.input}
                        value={component.label}
                        disabled={readOnly || pending}
                        onChange={(e) => {
                          const next = [...rules.weighting.components];
                          next[index] = { ...component, label: e.target.value, key: component.key || `c${index + 1}` };
                          setRules((current) => ({
                            ...current,
                            weighting: { mode: "components", components: next },
                          }));
                        }}
                      />
                    </label>
                    <label className={common.label}>
                      {t("fields.weightPercent")}
                      <input
                        className={common.input}
                        type="number"
                        min={0}
                        max={100}
                        value={formatPercentDisplay(component.weightPercent)}
                        disabled={readOnly || pending}
                        onChange={(e) => {
                          const next = [...rules.weighting.components];
                          next[index] = { ...component, weightPercent: Number(e.target.value) || 0 };
                          setRules((current) => ({
                            ...current,
                            weighting: { mode: "components", components: next },
                          }));
                        }}
                      />
                    </label>
                  </div>
                ))
              )}
              <p className={styles.totalMarks} data-testid="marking-scheme-weight-total">
                {t("weightTotal", { total: formatPercentDisplay(weightTotal) })}
                {fieldErrors._total?.length ? (
                  <span className={styles.error}> {t("weightMust100")}</span>
                ) : Math.abs(weightTotal - 100) > 0.01 ? (
                  <span className={weightTotal < 100 ? styles.hint : styles.error}>
                    {" "}
                    {weightTotal < 100
                      ? t("weightRemaining", { remaining: formatPercentDisplay(100 - weightTotal) })
                      : t("weightOver", { over: formatPercentDisplay(weightTotal - 100) })}
                  </span>
                ) : null}
              </p>
            </>
          ) : null}
        </fieldset>

        <fieldset className={styles.schemeBlock}>
          <legend className={styles.schemeQuestion}>{t("aiTheory.title")}</legend>
          <label className={cn(common.label, styles.wide)}>
            <input
              type="checkbox"
              checked={aiTheoryMarking}
              disabled={readOnly || pending}
              onChange={(e) => {
                const enabled = e.target.checked;
                setAiTheoryMarking(enabled);
                startTransition(async () => {
                  const result = await setExamPaperAiTheoryMarkingAction({ paperId, enabled });
                  if ("error" in result) {
                    setAiTheoryMarking(!enabled);
                    setError(t(`errors.${result.error}`));
                    return;
                  }
                  setNotice(enabled ? t("aiTheory.enabledNotice") : t("aiTheory.disabledNotice"));
                });
              }}
              data-testid="ai-theory-marking-toggle"
            />
            <span>{t("aiTheory.enable")}</span>
          </label>
          <p className={styles.hint}>{t("aiTheory.hint")}</p>
        </fieldset>

        <details className={styles.schemeOptional} open={showOptional} onToggle={(e) => setShowOptional((e.target as HTMLDetailsElement).open)}>
          <summary>{t("optionalTitle")}</summary>
          <div className={styles.formGrid}>
            <label className={common.label}>
              {t("fields.label")}
              <input className={common.input} value={label} disabled={readOnly || pending} onChange={(e) => setLabel(e.target.value)} />
            </label>
            <label className={common.label}>
              {t("fields.source")}
              <select className={common.input} value={source} disabled={readOnly || pending} onChange={(e) => setSource(e.target.value)}>
                <option value="printed">{t("sources.printed")}</option>
                <option value="extracted">{t("sources.extracted")}</option>
                <option value="staff">{t("sources.staff")}</option>
                <option value="practice">{t("sources.practice")}</option>
              </select>
            </label>
            <label className={cn(common.label, styles.wide)}>
              <span>{t("fields.verified")}</span>
              <input
                type="checkbox"
                checked={verified && source !== "practice"}
                disabled={readOnly || pending || source === "practice"}
                onChange={(e) => setVerified(e.target.checked)}
              />
              <span className={styles.hint}>{t("verifiedHint")}</span>
            </label>
            <label className={common.label}>
              {t("fields.reuseTemplate")}
              <select
                className={common.input}
                disabled={readOnly || pending || !templates.length}
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) applyTemplate(e.target.value);
                }}
              >
                <option value="">{t("chooseTemplate")}</option>
                {templates.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name}
                    {template.syllabusVersion ? ` (${template.syllabusVersion})` : ""}
                    {template.verified ? "" : ` — ${t("unverified")}`}
                  </option>
                ))}
              </select>
            </label>
            {!readOnly ? (
              <div className={styles.reviewActions}>
                <input
                  className={common.input}
                  value={templateName}
                  placeholder={t("fields.templateName")}
                  disabled={pending}
                  onChange={(e) => setTemplateName(e.target.value)}
                />
                <input
                  className={common.input}
                  value={syllabusVersion}
                  placeholder={t("fields.syllabusVersion")}
                  disabled={pending}
                  onChange={(e) => setSyllabusVersion(e.target.value)}
                />
                <button type="button" className={cn(styles.btn, styles.btnSecondary)} disabled={pending} onClick={saveAsTemplate}>
                  {t("saveTemplate")}
                </button>
              </div>
            ) : null}
          </div>
        </details>
      </div>

      <p className={styles.schemeSummary} data-testid="marking-scheme-summary">
        {summary}
      </p>

      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className={styles.filterNotice} role="status">
          {notice}
        </p>
      ) : null}

      {!readOnly ? (
        <div className={styles.reviewCardActions}>
          <button type="button" className={cn(styles.btn, styles.btnSecondary)} disabled={pending} onClick={() => save(false)}>
            {pending ? t("saving") : t("saveDraft")}
          </button>
          <button type="button" className={cn(styles.btn, styles.btnPrimary)} disabled={pending} onClick={() => save(true)} data-testid="approve-marking-scheme">
            {pending ? t("saving") : t("approve")}
          </button>
        </div>
      ) : null}
    </section>
  );
}
