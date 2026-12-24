"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import common from "@/components/admin/content/admin-content.module.css";
import builder from "@/components/admin/import/english-exam-builder.module.css";
import styles from "@/components/admin/content/theory-audit.module.css";
import {
  applyStemRepairAction,
  previewStemRepairAction,
  type StemRepairPreview,
  type TheoryAuditError,
} from "@/lib/content/theory-audit-actions";
import { stemParagraphs } from "@/lib/content/theory-stem-repair";

type State =
  | { kind: "idle" }
  | { kind: "none"; stemOnlyRepeats: boolean }
  | { kind: "preview"; preview: StemRepairPreview }
  | { kind: "applied"; version: number }
  | { kind: "error"; error: TheoryAuditError };

/** Read-only preview first; the stored stem changes only after staff confirm. */
export function TheoryStemRepair({ questionId, canPublish }: { questionId: string; canPublish: boolean }) {
  const t = useTranslations("admin.theoryAudit");
  const [state, setState] = useState<State>({ kind: "idle" });
  const [confirmed, setConfirmed] = useState(false);
  const [pending, startTransition] = useTransition();

  const preview = () =>
    startTransition(async () => {
      setConfirmed(false);
      const result = await previewStemRepairAction(questionId);
      if (!result.ok) setState({ kind: "error", error: result.error });
      else setState(result.preview ? { kind: "preview", preview: result.preview } : { kind: "none", stemOnlyRepeats: result.stemOnlyRepeats === true });
    });

  const apply = (value: StemRepairPreview) =>
    startTransition(async () => {
      const result = await applyStemRepairAction(value.questionId, value.current, value.next);
      setState(result.ok ? { kind: "applied", version: result.version } : { kind: "error", error: result.error });
    });

  const removed = state.kind === "preview" ? new Set(state.preview.removed) : new Set<string>();
  const blocked = state.kind === "preview" && state.preview.published && !canPublish;

  return (
    <div className={builder.stack}>
      <div className={builder.actions}>
        <button type="button" className={common.buttonSecondary} onClick={preview} disabled={pending}>
          {pending && state.kind !== "preview" ? t("previewing") : t("preview")}
        </button>
      </div>
      {state.kind === "none" ? <p className={builder.hint} role="status">{t(state.stemOnlyRepeats ? "stemOnlyRepeats" : "noRepair")}</p> : null}
      {state.kind === "error" ? <p className={builder.error} role="alert">{t(`errors.${state.error}`)}</p> : null}
      {state.kind === "applied" ? <p className={builder.success} role="status">{t("applied", { version: state.version })}</p> : null}
      {state.kind === "preview" ? (
        <div className={builder.stack}>
          <div className={styles.compare}>
            <section aria-labelledby={`before-${questionId}`}>
              <h3 id={`before-${questionId}`} className={builder.subheading}>{t("before")}</h3>
              <ul className={styles.paragraphs}>
                {stemParagraphs(state.preview.current).map((paragraph, index) => (
                  <li key={index} data-removed={removed.has(paragraph) ? "true" : undefined}>
                    {removed.has(paragraph) ? <span className={common.srOnly}>{t("removedLabel")} </span> : null}
                    {paragraph}
                  </li>
                ))}
              </ul>
            </section>
            <section aria-labelledby={`after-${questionId}`}>
              <h3 id={`after-${questionId}`} className={builder.subheading}>{t("after")}</h3>
              <ul className={styles.paragraphs}>
                {stemParagraphs(state.preview.next).map((paragraph, index) => (
                  <li key={index}>{paragraph}</li>
                ))}
              </ul>
            </section>
          </div>
          <p className={builder.hint}>{t("safety")}</p>
          {state.preview.published ? <p className={builder.hint}>{t("publishedNote")}</p> : null}
          {blocked ? (
            <p className={builder.error} role="alert">{t("errors.permission")}</p>
          ) : (
            <>
              <label className={builder.confirm}>
                <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
                <span>{t("confirm")}</span>
              </label>
              <div className={builder.actions}>
                <button
                  type="button"
                  className={common.button}
                  disabled={!confirmed || pending}
                  onClick={() => apply(state.preview)}
                >
                  {pending ? t("applying") : t("apply")}
                </button>
              </div>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
