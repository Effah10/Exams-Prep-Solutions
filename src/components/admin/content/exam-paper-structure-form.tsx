"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import { setExamPaperSourceAction } from "@/lib/content/exam-paper-actions";
import { applyStructureSelectionAction, setExamPaperProfileAction, type StructureActionError } from "@/lib/content/exam-structure-actions";
import { STRUCTURE_PROFILES, type StructureProfileKey } from "@/lib/content/exam-structure";
import { PAPER_SOURCE_CLASSIFICATIONS, type PaperSourceClassification } from "@/lib/content/paper-source";
import c from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/content/exam-paper.module.css";
import { cn } from "@/utils/cn";

export type StructureFormValues = {
  profile: StructureProfileKey | "none";
  partATo: number;
  partBTo: number;
  essays: number;
  essayPick: number;
  questions: number;
  sectionA: number;
  sectionB: number;
  sectionBPick: number;
  candidateCategory: "" | "school" | "private";
  examVersion: string;
  source: PaperSourceClassification | null;
};

const SELECTION_RULES = ["answer_all", "answer_any", "required_plus_any", "none"] as const;

const PARAMS: Record<StructureProfileKey, { name: keyof StructureFormValues; min: number; max: number }[]> = {
  english_language_paper1: [
    { name: "partATo", min: 10, max: 200 },
    { name: "partBTo", min: 11, max: 300 },
  ],
  english_language_paper2: [
    { name: "essays", min: 1, max: 10 },
    { name: "essayPick", min: 1, max: 10 },
  ],
  core_mathematics_paper1: [{ name: "questions", min: 1, max: 200 }],
  core_mathematics_paper2: [
    { name: "sectionA", min: 1, max: 30 },
    { name: "sectionB", min: 1, max: 30 },
    { name: "sectionBPick", min: 1, max: 30 },
  ],
};

export function ExamPaperStructureForm({
  paperId,
  initial,
  readOnly,
  canEditSource,
  hasSelectionRule,
}: {
  paperId: string;
  initial: StructureFormValues;
  readOnly: boolean;
  canEditSource: boolean;
  hasSelectionRule: boolean;
}) {
  const t = useTranslations("admin.examStructure");
  const tb = useTranslations("admin.englishBuilder");
  const router = useRouter();
  const [values, setValues] = useState(initial);
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ tone: "error" | "status"; text: string } | null>(null);

  const set = <K extends keyof StructureFormValues>(key: K, value: StructureFormValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }));

  const fail = (code: StructureActionError) => setMessage({ tone: "error", text: tb(`errors.${code}`) });

  const save = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData();
    form.set("paperId", paperId);
    form.set("profile", values.profile);
    for (const param of params) form.set(param.name, String(values[param.name]));
    form.set("candidateCategory", values.candidateCategory);
    form.set("examVersion", values.examVersion);
    setMessage(null);
    startTransition(async () => {
      if (canEditSource && values.source && values.source !== initial.source) {
        const source = await setExamPaperSourceAction({ paperIds: [paperId], classification: values.source });
        if (!source.ok) return fail(source.error);
      }
      const result = await setExamPaperProfileAction(form);
      if (!result.ok) return fail(result.error);
      setMessage({ tone: "status", text: t("saved") });
      router.refresh();
    });
  };

  const applyRule = () => {
    setMessage(null);
    startTransition(async () => {
      const result = await applyStructureSelectionAction(paperId);
      if (!result.ok) return fail(result.error);
      const rule = SELECTION_RULES.find((item) => item === result.rule) ?? "none";
      setMessage({ tone: "status", text: tb("selectionApplied", { rule: tb(`rules.${rule}`) }) });
      router.refresh();
    });
  };

  const params = values.profile === "none" ? [] : PARAMS[values.profile];

  return (
    <form onSubmit={save} className={styles.formGrid} data-testid="exam-structure-form">
      <label>
        <span className={c.label}>{t("profile")}</span>
        <select
          name="profile"
          className={c.select}
          value={values.profile}
          disabled={readOnly || pending}
          onChange={(event) => set("profile", event.target.value as StructureFormValues["profile"])}
        >
          <option value="none">{t("profiles.none")}</option>
          {STRUCTURE_PROFILES.map((profile) => (
            <option key={profile} value={profile}>
              {t(`profiles.${profile}`)}
            </option>
          ))}
        </select>
      </label>
      {params.map((param) => (
        <label key={param.name}>
          <span className={c.label}>{t(`params.${param.name}` as "params.partATo")}</span>
          <input
            type="number"
            name={param.name}
            className={c.input}
            min={param.min}
            max={param.max}
            required
            value={String(values[param.name])}
            disabled={readOnly || pending}
            onChange={(event) => set(param.name, Number(event.target.value) as never)}
          />
        </label>
      ))}
      <label>
        <span className={c.label}>{tb("fields.candidateCategory")}</span>
        <select
          name="candidateCategory"
          className={c.select}
          value={values.candidateCategory}
          disabled={readOnly || pending}
          onChange={(event) => set("candidateCategory", event.target.value as StructureFormValues["candidateCategory"])}
        >
          <option value="">{tb("categories.none")}</option>
          <option value="school">{tb("categories.school")}</option>
          <option value="private">{tb("categories.private")}</option>
        </select>
      </label>
      <label>
        <span className={c.label}>{tb("fields.examVersion")}</span>
        <input
          name="examVersion"
          className={c.input}
          maxLength={40}
          pattern="[A-Za-z0-9][A-Za-z0-9 ._/()\-]{0,39}"
          placeholder={tb("versionPlaceholder")}
          value={values.examVersion}
          disabled={readOnly || pending}
          onChange={(event) => set("examVersion", event.target.value)}
        />
      </label>
      <label>
        <span className={c.label}>{tb("fields.source")}</span>
        <select
          className={c.select}
          value={values.source ?? ""}
          disabled={readOnly || !canEditSource || pending}
          onChange={(event) => set("source", (event.target.value || null) as PaperSourceClassification | null)}
        >
          {values.source === null ? <option value="">{t("sourceUnconfirmed")}</option> : null}
          {PAPER_SOURCE_CLASSIFICATIONS.map((source) => (
            <option key={source} value={source}>
              {tb(`sources.${source}`)}
            </option>
          ))}
        </select>
        <span className={c.hint}>{t("sourceHint")}</span>
      </label>
      <p className={cn(c.hint, styles.wide)}>{t("versionHint")}</p>
      {readOnly ? null : (
        <div className={cn(styles.formFoot, styles.wide)}>
          <button type="submit" className={cn(styles.btn, styles.btnPrimary)} disabled={pending} data-testid="exam-structure-save">
            {pending ? t("saving") : t("save")}
          </button>
          {hasSelectionRule ? (
            <button type="button" className={cn(styles.btn, styles.btnSecondary)} disabled={pending} onClick={applyRule}>
              {tb("applySelection")}
            </button>
          ) : null}
        </div>
      )}
      {message ? (
        <p className={cn(message.tone === "error" ? styles.errorText : c.hint, styles.wide)} role={message.tone === "error" ? "alert" : "status"}>
          {message.text}
        </p>
      ) : null}
    </form>
  );
}
