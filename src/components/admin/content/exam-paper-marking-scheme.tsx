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
  type MarkingSchemeTemplateRow,
} from "@/lib/content/marking-scheme-actions";
import {
  emptyMarkingSchemeRules,
  legacySchemeDraft,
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

export function ExamPaperMarkingSchemePanel({
  paperId,
  subjectId,
  paperType,
  instructions,
  questionSelectionRule,
  questionSelectionConfig,
  members,
  readOnly,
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
}) {
  const t = useTranslations("admin.examPapers.markingScheme");
  const [scheme, setScheme] = useState<PaperMarkingScheme | null>(null);
  const [rules, setRules] = useState<PaperMarkingSchemeRules>(() => emptyMarkingSchemeRules());
  const [source, setSource] = useState("practice");
  const [verified, setVerified] = useState(false);
  const [label, setLabel] = useState("Paper marking scheme");
  const [conflicts, setConflicts] = useState<string[]>([]);
  const [templates, setTemplates] = useState<MarkingSchemeTemplateRow[]>([]);
  const [templateName, setTemplateName] = useState("");
  const [syllabusVersion, setSyllabusVersion] = useState("");
  const [showOptional, setShowOptional] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const paperQuestionIds = members.map((m) => m.questionId);
  const weighted = rules.weighting.mode === "components";
  const weightTotal = rules.weighting.components.reduce((sum, row) => sum + (Number(row.weightPercent) || 0), 0);
  const remaining = Math.round((100 - weightTotal) * 100) / 100;
  const visibleConflicts = displayConflicts(conflicts);

  const summary = useMemo(() => {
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
      ? t("summary.weighted", { total: weightTotal })
      : t("summary.rawMarks");
    return t("summary.line", { selection, marks, percent });
  }, [members.length, rules, t, weightTotal, weighted]);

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
        setScheme(current.scheme);
        setRules(current.scheme.rules);
        setSource(current.scheme.source);
        setVerified(current.scheme.verified);
        setLabel(current.scheme.label);
        setConflicts(displayConflicts(current.scheme.conflicts));
      } else {
        const seeded = legacySchemeDraft({
          questionSelectionRule,
          questionSelectionConfig,
          instructions,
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
    startTransition(async () => {
      const result = await savePaperMarkingSchemeAction({
        paperId,
        rules,
        source,
        label,
        verified: source === "practice" ? false : verified,
        conflicts: displayConflicts(conflicts),
        approve,
        paperQuestionIds,
      });
      if ("error" in result) {
        if (result.error === "validation") {
          setError(t("errors.validation", { issues: (result.issues ?? []).join(", ") }));
          return;
        }
        setError(t(`errors.${result.error}`));
        return;
      }
      setScheme({
        id: result.id,
        version: result.version,
        status: result.status as "draft" | "approved",
        source: source as PaperMarkingScheme["source"],
        verified: source === "practice" ? false : verified,
        label,
        conflicts: displayConflicts(conflicts),
        rules,
        templateId: null,
        approvedAt: approve ? new Date().toISOString() : null,
      });
      setNotice(approve ? t("approvedNotice") : t("savedNotice"));
    });
  };

  const applyTemplate = (templateId: string) => {
    const template = templates.find((row) => row.id === templateId);
    if (!template) return;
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
      const components =
        current.weighting.components.length > 0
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
  };

  const setComponents = (components: SchemeComponent[]) => {
    setRules((current) => ({
      ...current,
      weighting: {
        mode: components.length ? "components" : "unweighted",
        components,
      },
    }));
  };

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
          {t("conflicts", { list: visibleConflicts.join(", ") })}
        </p>
      ) : null}

      <div className={styles.schemeSections}>
        <fieldset className={styles.schemeBlock}>
          <legend className={styles.schemeQuestion}>{t("questions.which")}</legend>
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
          {rules.selection.mode === "sections" ? (
            <div className={styles.wide}>
              <p className={styles.hint}>{t("sectionsHint")}</p>
              {(rules.selection.sections ?? []).map((section, index) => (
                <div key={section.key || index} className={styles.markingPointRow}>
                  <input
                    className={common.input}
                    value={section.label}
                    disabled={readOnly || pending}
                    placeholder={t("fields.sectionLabel")}
                    onChange={(e) =>
                      setRules((current) => {
                        const sections = [...(current.selection.sections ?? [])];
                        sections[index] = { ...section, label: e.target.value, key: section.key || `s${index + 1}` };
                        return { ...current, selection: { ...current.selection, sections } };
                      })
                    }
                  />
                  <input
                    className={common.input}
                    type="number"
                    min={1}
                    value={section.pick}
                    disabled={readOnly || pending}
                    aria-label={t("fields.sectionPick")}
                    onChange={(e) =>
                      setRules((current) => {
                        const sections = [...(current.selection.sections ?? [])];
                        sections[index] = { ...section, pick: Number(e.target.value) || 1 };
                        return { ...current, selection: { ...current.selection, sections } };
                      })
                    }
                  />
                </div>
              ))}
              {!readOnly ? (
                <button
                  type="button"
                  className={cn(styles.btn, styles.btnSecondary)}
                  disabled={pending}
                  onClick={() =>
                    setRules((current) => ({
                      ...current,
                      selection: {
                        ...current.selection,
                        sections: [
                          ...(current.selection.sections ?? []),
                          { key: `s${(current.selection.sections?.length ?? 0) + 1}`, label: "", questionIds: [], pick: 1 },
                        ],
                      },
                    }))
                  }
                >
                  {t("addSection")}
                </button>
              ) : null}
            </div>
          ) : null}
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
              {rules.weighting.components.map((component, index) => (
                <div key={component.key || index} className={styles.markingPointRow}>
                  <input
                    className={common.input}
                    value={component.label}
                    disabled={readOnly || pending}
                    placeholder={t("fields.componentLabel")}
                    onChange={(e) => {
                      const next = [...rules.weighting.components];
                      next[index] = { ...component, label: e.target.value, key: component.key || `c${index + 1}` };
                      setComponents(next);
                    }}
                  />
                  <input
                    className={common.input}
                    type="number"
                    min={0}
                    max={100}
                    value={component.weightPercent}
                    disabled={readOnly || pending}
                    aria-label={t("fields.weightPercent")}
                    onChange={(e) => {
                      const next = [...rules.weighting.components];
                      next[index] = { ...component, weightPercent: Number(e.target.value) || 0 };
                      setComponents(next);
                    }}
                  />
                  <select
                    className={common.input}
                    value={component.questionKinds?.[0] ?? "all"}
                    disabled={readOnly || pending}
                    onChange={(e) => {
                      const next = [...rules.weighting.components];
                      const value = e.target.value;
                      next[index] = {
                        ...component,
                        questionKinds: value === "all" ? undefined : [value as "objective" | "theory"],
                      };
                      setComponents(next);
                    }}
                  >
                    <option value="all">{t("kinds.all")}</option>
                    <option value="objective">{t("kinds.objective")}</option>
                    <option value="theory">{t("kinds.theory")}</option>
                  </select>
                </div>
              ))}
              <p className={styles.totalMarks} data-testid="marking-scheme-weight-total">
                {t("weightTotal", { total: weightTotal })}
                {Math.abs(weightTotal - 100) > 0.01 ? (
                  <span className={remaining > 0 ? styles.hint : styles.error}>
                    {" "}
                    {remaining > 0
                      ? t("weightRemaining", { remaining })
                      : remaining < 0
                        ? t("weightOver", { over: Math.abs(remaining) })
                        : t("weightMust100")}
                  </span>
                ) : (
                  <span className={styles.hint}> {t("weightComplete")}</span>
                )}
              </p>
              {!readOnly ? (
                <button
                  type="button"
                  className={cn(styles.btn, styles.btnSecondary)}
                  disabled={pending}
                  onClick={() =>
                    setComponents([
                      ...rules.weighting.components,
                      { key: `c${rules.weighting.components.length + 1}`, label: "", weightPercent: 0, questionKinds: ["theory"] },
                    ])
                  }
                >
                  {t("addComponent")}
                </button>
              ) : null}
            </>
          ) : null}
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
