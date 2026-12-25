"use client";

import { ImagePlus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState, useTransition } from "react";

import { AssetLightbox } from "@/components/admin/import/asset-lightbox";
import {
  appendQuestionFigure,
  listQuestionFigures,
  replaceQuestionFigureAt,
  updateQuestionFigureAlt,
  type QuestionFigurePlacement,
  type QuestionFigureRef,
} from "@/lib/content/eps-assets";
import { signEpsAssetsAction, uploadQuestionFigureAction } from "@/lib/content/question-actions";
import type { QuestionDraft } from "@/lib/content/question-rules";
import { cn } from "@/utils/cn";
import c from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/content/question-bank.module.css";

async function fileFromClipboard(): Promise<File | null> {
  if (!navigator.clipboard?.read) return null;
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const type = item.types.find((value) => value.startsWith("image/"));
      if (!type) continue;
      const blob = await item.getType(type);
      const extension = type.split("/")[1] || "png";
      return new File([blob], `pasted-figure.${extension}`, { type });
    }
  } catch {
    return null;
  }
  return null;
}

function imageFromTransfer(data: DataTransfer | null): File | null {
  if (!data) return null;
  for (const file of Array.from(data.files)) {
    if (file.type.startsWith("image/")) return file;
  }
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind === "file" && item.type.startsWith("image/")) {
      const file = item.getAsFile();
      if (file) return file;
    }
  }
  return null;
}

function workingField(draft: QuestionDraft) {
  return draft.questionType === "objective" ? "explanation" : "modelAnswer";
}

function applyFigureChange(
  draft: QuestionDraft,
  figure: QuestionFigureRef,
  next: { alt: string; path: string } | null,
): Partial<QuestionDraft> {
  if (figure.placement === "question") {
    return { questionText: replaceQuestionFigureAt(draft.questionText, figure.lineIndex, next) };
  }
  const field = workingField(draft);
  return { [field]: replaceQuestionFigureAt(draft[field], figure.lineIndex, next) };
}

function applyFigureAlt(draft: QuestionDraft, figure: QuestionFigureRef, alt: string): Partial<QuestionDraft> {
  if (figure.placement === "question") {
    return { questionText: updateQuestionFigureAlt(draft.questionText, figure.lineIndex, alt) };
  }
  const field = workingField(draft);
  return { [field]: updateQuestionFigureAlt(draft[field], figure.lineIndex, alt) };
}

export function QuestionFiguresField({
  draft,
  assetNamespace,
  onChange,
}: {
  draft: QuestionDraft;
  /** UUID folder for new uploads (`{namespace}/assets/editor/...`). */
  assetNamespace: string;
  onChange: (patch: Partial<QuestionDraft>) => void;
}) {
  const t = useTranslations("admin.questionBank.editor");
  const [pending, startTransition] = useTransition();
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [placement, setPlacement] = useState<QuestionFigurePlacement>("question");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [enlarged, setEnlarged] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const figures = useMemo(
    () =>
      listQuestionFigures({
        questionText: draft.questionText,
        explanation: draft.explanation,
        modelAnswer: draft.modelAnswer,
        questionType: draft.questionType,
      }),
    [draft.questionText, draft.explanation, draft.modelAnswer, draft.questionType],
  );

  const pathsKey = figures.map((figure) => figure.path).join("|");
  useEffect(() => {
    const paths = figures.map((figure) => figure.path);
    if (!paths.length) {
      setUrls({});
      return;
    }
    let cancelled = false;
    void signEpsAssetsAction(paths).then((result) => {
      if (!cancelled && "ok" in result && result.ok) setUrls(result.urls);
    });
    return () => {
      cancelled = true;
    };
  }, [pathsKey]);

  const upload = (file: File, target?: QuestionFigureRef) => {
    setError(null);
    const fd = new FormData();
    fd.set("file", file);
    fd.set("namespace", assetNamespace);
    fd.set("assetId", target ? `replace-${target.path.split("/").pop() || crypto.randomUUID()}` : crypto.randomUUID());
    startTransition(async () => {
      const result = await uploadQuestionFigureAction(fd);
      if (!("ok" in result && result.ok)) {
        const code = "error" in result ? result.error : "invalid";
        if (code === "unsupportedFormat") setError(t("figureErrors.unsupportedFormat"));
        else if (code === "file_too_large") setError(t("figureErrors.file_too_large"));
        else if (code === "storageFailed") setError(t("figureErrors.storageFailed"));
        else setError(t("figureErrors.invalid"));
        return;
      }
      const alt = (target?.alt || description || t("figureDefaultAlt")).trim();
      setUrls((current) => ({ ...current, [result.path]: result.url }));
      if (target) {
        onChange(applyFigureChange(draft, target, { alt, path: result.path }));
      } else if (placement === "question") {
        onChange({ questionText: appendQuestionFigure(draft.questionText, alt, result.path) });
      } else {
        const field = workingField(draft);
        onChange({ [field]: appendQuestionFigure(draft[field], alt, result.path) });
      }
      setDescription("");
    });
  };

  return (
    <div className={styles.figuresPanel} data-testid="question-figures">
      <div className={styles.figuresHead}>
        <h3 className={c.label}>{t("figuresTitle")}</h3>
        <p className={c.hint}>{t("figuresHelp")}</p>
      </div>

      {figures.length ? (
        <ul className={styles.figureList}>
          {figures.map((figure) => {
            const preview = urls[figure.path];
            return (
              <li key={`${figure.placement}:${figure.lineIndex}:${figure.path}`} className={styles.figureCard} data-testid={`question-figure-${figure.placement}-${figure.lineIndex}`}>
                <div className={styles.figureMeta}>
                  <span className={styles.figurePlacement}>
                    {figure.placement === "question" ? t("figurePlacementQuestion") : t("figurePlacementExplanation")}
                  </span>
                  <label className={styles.figureAlt}>
                    <span className={styles.sr}>{t("figureDescription")}</span>
                    <input
                      className={c.input}
                      value={figure.alt}
                      maxLength={120}
                      onChange={(event) => onChange(applyFigureAlt(draft, figure, event.target.value))}
                      placeholder={t("figureDescriptionPlaceholder")}
                    />
                  </label>
                </div>
                {preview ? (
                  <button type="button" className={styles.figureThumb} onClick={() => setEnlarged(preview)} aria-label={t("figureEnlarge")}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={preview} alt={figure.alt || t("figureDefaultAlt")} />
                  </button>
                ) : (
                  <p className={styles.figureMissing} role="status">
                    {t("figureUnavailable")}
                  </p>
                )}
                <div className={styles.figureActions}>
                  <label className={styles.figureUpload}>
                    <span>{t("figureReplace")}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/gif,image/bmp,image/webp,.png,.jpg,.jpeg,.gif,.bmp,.webp"
                      disabled={pending}
                      onChange={(event) => {
                        const file = event.currentTarget.files?.[0];
                        event.currentTarget.value = "";
                        if (file) upload(file, figure);
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className={c.buttonSecondary}
                    disabled={pending}
                    onClick={() => {
                      setError(null);
                      startTransition(async () => {
                        const file = await fileFromClipboard();
                        if (!file) {
                          setError(t("figurePasteUnavailable"));
                          return;
                        }
                        upload(file, figure);
                      });
                    }}
                  >
                    {t("figurePaste")}
                  </button>
                  {confirmRemove === `${figure.placement}:${figure.lineIndex}` ? (
                    <span className={styles.figureActions} role="group" aria-label={t("figureRemoveConfirmLabel")}>
                      <button
                        type="button"
                        className={c.buttonSecondary}
                        disabled={pending}
                        data-testid="question-figure-remove-confirm"
                        onClick={() => {
                          setConfirmRemove(null);
                          onChange(applyFigureChange(draft, figure, null));
                        }}
                      >
                        {t("figureRemoveConfirm")}
                      </button>
                      <button type="button" className={c.buttonSecondary} onClick={() => setConfirmRemove(null)}>
                        {t("figureRemoveCancel")}
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className={styles.iconButton}
                      disabled={pending}
                      aria-label={t("figureRemove")}
                      data-testid="question-figure-remove"
                      onClick={() => setConfirmRemove(`${figure.placement}:${figure.lineIndex}`)}
                    >
                      <Trash2 aria-hidden="true" size={17} />
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className={styles.previewNote}>{t("figuresEmpty")}</p>
      )}

      <div
        className={cn(styles.figureAdd, dragging && styles.figureDropActive)}
        data-testid="question-figure-drop"
        onPaste={(event) => {
          const file = imageFromTransfer(event.clipboardData);
          if (!file || pending) return;
          event.preventDefault();
          upload(file);
        }}
        onDragOver={(event) => {
          if (!Array.from(event.dataTransfer.types).includes("Files")) return;
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          setDragging(false);
          const file = imageFromTransfer(event.dataTransfer);
          if (!file) return;
          event.preventDefault();
          if (!pending) upload(file);
        }}
      >
        <p className={c.hint}>{t("figureDropHint")}</p>
        <label className={styles.figureAlt}>
          <span>{t("figureDescription")}</span>
          <input
            className={c.input}
            value={description}
            maxLength={120}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={t("figureDescriptionPlaceholder")}
          />
        </label>
        <fieldset className={styles.figurePlacementGroup}>
          <legend className={styles.sr}>{t("figurePlacementLegend")}</legend>
          <label className={styles.previewToggle}>
            <input type="radio" name="figure-placement" checked={placement === "question"} onChange={() => setPlacement("question")} />
            {t("figurePlacementQuestion")}
          </label>
          <label className={styles.previewToggle}>
            <input type="radio" name="figure-placement" checked={placement === "explanation"} onChange={() => setPlacement("explanation")} />
            {t("figurePlacementExplanation")}
          </label>
        </fieldset>
        <div className={styles.figureActions}>
          <button
            type="button"
            className={c.buttonSecondary}
            disabled={pending}
            data-testid="question-figure-add"
            onClick={() => {
              setError(null);
              startTransition(async () => {
                const file = await fileFromClipboard();
                if (!file) {
                  setError(t("figurePasteUnavailable"));
                  return;
                }
                upload(file);
              });
            }}
          >
            <ImagePlus aria-hidden="true" size={17} />
            {t("figureAdd")}
          </button>
          <label className={cn(c.buttonSecondary, styles.figureUpload)}>
            <span>{t("figureUpload")}</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/gif,image/bmp,image/webp,.png,.jpg,.jpeg,.gif,.bmp,.webp"
              disabled={pending}
              data-testid="question-figure-upload"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) upload(file);
              }}
            />
          </label>
        </div>
        {error ? (
          <p className={c.fieldError} role="alert">
            {error}
          </p>
        ) : null}
      </div>

      {enlarged ? <AssetLightbox src={enlarged} closeLabel={t("figureClose")} onClose={() => setEnlarged(null)} /> : null}
    </div>
  );
}
