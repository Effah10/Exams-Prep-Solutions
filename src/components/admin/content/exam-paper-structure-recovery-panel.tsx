"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import {
  applyPaperStructureRecoveryAction,
  attachSectionImageToPaperQuestionsAction,
  previewPaperStructureRecoveryAction,
} from "@/lib/content/exam-paper-actions";
import { uploadQuestionFigureAction } from "@/lib/content/question-actions";
import type { StructureRecoveryPreview } from "@/lib/content/exam-paper-structure-recovery";
import styles from "@/components/admin/content/exam-paper.module.css";
import { cn } from "@/utils/cn";

export type RecoveryPanelMember = {
  questionId: string;
  displayOrder: number;
  sourceNumber: number | null;
  questionType: "objective" | "theory";
  status: string;
};

function parseQuestionRangeSelection(
  rangeInput: string,
  members: readonly RecoveryPanelMember[],
): string[] {
  const clean = rangeInput.trim();
  if (!clean) return [];
  const wantedNumbers = new Set<number>();
  for (const token of clean.split(/[,\s]+/)) {
    if (!token) continue;
    const rangeMatch = token.match(/^(\d+)\s*[-–]\s*(\d+)$/);
    if (rangeMatch) {
      const start = Math.min(Number(rangeMatch[1]), Number(rangeMatch[2]));
      const end = Math.max(Number(rangeMatch[1]), Number(rangeMatch[2]));
      for (let n = start; n <= end && n - start < 500; n += 1) wantedNumbers.add(n);
      continue;
    }
    if (/^\d+$/.test(token)) {
      wantedNumbers.add(Number(token));
    }
  }
  return members
    .filter((m) => m.status === "draft" && wantedNumbers.has(m.sourceNumber ?? m.displayOrder))
    .map((m) => m.questionId);
}

export function ExamPaperStructureRecoveryPanel({
  paperId,
  members = [],
  documents = [],
}: {
  paperId: string;
  documents?: { id: string; filename: string }[];
  members?: readonly RecoveryPanelMember[];
}) {
  const t = useTranslations("admin.examPapers.structureRecovery");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [preview, setPreview] = useState<StructureRecoveryPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [appliedCount, setAppliedCount] = useState<number | null>(null);

  // Fallback cropped section/passage image state
  const [imageAlt, setImageAlt] = useState("Section directions or passage");
  const [imagePlacement, setImagePlacement] = useState<"above" | "below">("above");
  const [uploadedAsset, setUploadedAsset] = useState<{ path: string; url: string } | null>(null);
  const [imageTargetRange, setImageTargetRange] = useState("");
  const [selectedImageQuestionIds, setSelectedImageQuestionIds] = useState<Set<string>>(new Set());
  const [imageError, setImageError] = useState<string | null>(null);
  const [imageStatus, setImageStatus] = useState<string | null>(null);

  const draftMembers = members.filter((m) => m.status === "draft");

  const handlePreview = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    startPreview(new FormData(event.currentTarget));
  };

  const startPreview = (formData: FormData) => {
    formData.set("paperId", paperId);
    setError(null);
    setAppliedCount(null);
    startTransition(async () => {
      const result = await previewPaperStructureRecoveryAction(formData);
      if ("error" in result) {
        setError(t(`errors.${result.error}` as "errors.invalid"));
        setPreview(null);
        return;
      }
      setPreview(result.preview);
    });
  };

  const handleApply = () => {
    if (!preview || preview.ready.length === 0) return;
    setError(null);
    startTransition(async () => {
      const updates = preview.ready
        .filter((item) => item.proposedText)
        .map((item) => ({ questionId: item.questionId, proposedText: item.proposedText! }));
      const result = await applyPaperStructureRecoveryAction(paperId, updates);
      if ("error" in result) {
        if (result.error === "partialSaveFailed") {
          setError(
            t("errors.partialSaveFailed", {
              updated: result.updated ?? 0,
              failed: result.failed ?? 0,
            }),
          );
        } else {
          setError(t(`errors.${result.error}` as "errors.saveFailed"));
        }
        return;
      }
      setAppliedCount(result.updated);
      setPreview(null);
      router.refresh();
    });
  };

  const uploadImageFile = (file: File) => {
    setImageError(null);
    setImageStatus(null);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("file", file);
      fd.set("namespace", paperId);
      const res = await uploadQuestionFigureAction(fd);
      if ("error" in res) {
        setImageError(t("fallbackImage.uploadFailed"));
        return;
      }
      setUploadedAsset({ path: res.path, url: res.url });
      setImageStatus(t("fallbackImage.uploadedReady"));
    });
  };

  const handleImagePaste = (event: React.ClipboardEvent<HTMLDivElement>) => {
    const items = event.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          event.preventDefault();
          uploadImageFile(file);
          return;
        }
      }
    }
  };

  const toggleImageQuestion = (questionId: string) => {
    setSelectedImageQuestionIds((prev) => {
      const next = new Set(prev);
      if (next.has(questionId)) next.delete(questionId);
      else next.add(questionId);
      return next;
    });
  };

  const applyRangeToSelection = () => {
    const ids = parseQuestionRangeSelection(imageTargetRange, draftMembers);
    setSelectedImageQuestionIds(new Set(ids));
  };

  const handleAttachImage = () => {
    if (!uploadedAsset) return;
    const ids =
      selectedImageQuestionIds.size > 0
        ? Array.from(selectedImageQuestionIds)
        : parseQuestionRangeSelection(imageTargetRange, draftMembers);
    if (ids.length === 0) {
      setImageError(t("fallbackImage.selectQuestions"));
      return;
    }
    setImageError(null);
    setImageStatus(null);
    const safeAlt = imageAlt.replace(/[\[\]()]/g, "").trim() || "Section block";
    const imageMarkdown = `![${safeAlt}](eps-asset:${uploadedAsset.path})`;
    startTransition(async () => {
      const result = await attachSectionImageToPaperQuestionsAction({
        paperId,
        questionIds: ids,
        imageMarkdown,
        placement: imagePlacement,
      });
      if ("error" in result) {
        setImageError(t(`errors.${result.error}` as "errors.saveFailed"));
        return;
      }
      setImageStatus(t("fallbackImage.attached", { count: result.updated }));
      router.refresh();
    });
  };

  return (
    <section id="recover-content" className={styles.panel} data-testid="paper-structure-recovery">
      <h2 className={styles.panelTitle}>{t("title")}</h2>
      <p className={styles.hint}>{t("description")}</p>
      {documents.length ? (
        <div className={styles.formFoot}>
          {documents.slice(0, 3).map((document) => (
            <button key={document.id} type="button" className={cn(styles.btn, styles.btnPrimary)} disabled={pending} onClick={() => {
              const formData = new FormData();
              formData.set("documentId", document.id);
              startPreview(formData);
            }}>
              {t("useStored", { filename: document.filename })}
            </button>
          ))}
        </div>
      ) : null}
      <form onSubmit={handlePreview} className={styles.formFoot}>
        <input
          type="file"
          aria-label={t("chooseFile")}
          name="file"
          accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          required
          disabled={pending}
        />
        <button type="submit" className={cn(styles.btn, styles.btnSecondary)} disabled={pending}>
          {pending ? t("working") : t("preview")}
        </button>
      </form>
      {error ? (
        <p className={styles.errorText} role="alert">
          {error}
        </p>
      ) : null}
      {appliedCount !== null ? (
        <p className={styles.hint} role="status">
          {t("applied", { count: appliedCount })}
        </p>
      ) : null}
      {preview ? (
        <div className={styles.recoveryPreview}>
          <p className={styles.hint}>
            {t("summary", {
              ready: preview.ready.length,
              unchanged: preview.unchanged.length,
              staffEdited: preview.staffEdited.length,
              uncertain: preview.uncertain.length,
            })}
          </p>
          {preview.staffEdited.length > 0 ? (
            <p className={styles.hint}>
              {t("flaggedStaffEdited", {
                numbers: preview.staffEdited.map((item) => `Q${item.sourceNumber ?? item.displayOrder}`).join(", "),
              })}
            </p>
          ) : null}
          {preview.uncertain.length > 0 ? (
            <p className={styles.hint}>
              {t("flaggedUncertain", {
                numbers: preview.uncertain.map((item) => `Q${item.sourceNumber ?? item.displayOrder}`).join(", "),
              })}
            </p>
          ) : null}
          {preview.ready.length > 0 ? (
            <button
              type="button"
              className={cn(styles.btn, styles.btnPrimary)}
              disabled={pending}
              onClick={handleApply}
            >
              {t("apply", { count: preview.ready.length })}
            </button>
          ) : null}
        </div>
      ) : null}

      {draftMembers.length > 0 ? (
        <details className={styles.recoveryPreview}>
          <summary className={styles.hint}>{t("fallbackImage.toggle")}</summary>
          <div onPaste={handleImagePaste} style={{ marginTop: "0.75rem", display: "grid", gap: "0.65rem" }}>
            <p className={styles.hint}>{t("fallbackImage.hint")}</p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" }}>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={pending}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) uploadImageFile(file);
                }}
              />
              <input
                type="text"
                value={imageAlt}
                onChange={(e) => setImageAlt(e.target.value)}
                placeholder={t("fallbackImage.captionPlaceholder")}
                disabled={pending}
                aria-label={t("fallbackImage.captionLabel")}
              />
              <select
                value={imagePlacement}
                onChange={(e) => setImagePlacement(e.target.value === "below" ? "below" : "above")}
                disabled={pending}
                aria-label={t("fallbackImage.placementLabel")}
              >
                <option value="above">{t("fallbackImage.placementAbove")}</option>
                <option value="below">{t("fallbackImage.placementBelow")}</option>
              </select>
            </div>

            {uploadedAsset ? (
              <div style={{ border: "1px solid var(--border-subtle, #d8dee6)", borderRadius: 8, padding: "0.65rem" }}>
                <p className={styles.hint}>
                  {t("fallbackImage.previewLabel", {
                    placement:
                      imagePlacement === "below"
                        ? t("fallbackImage.placementBelow")
                        : t("fallbackImage.placementAbove"),
                  })}
                </p>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={uploadedAsset.url}
                  alt={imageAlt}
                  style={{ maxWidth: "100%", maxHeight: 240, objectFit: "contain", borderRadius: 4 }}
                />
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginTop: "0.65rem", alignItems: "center" }}>
                  <input
                    type="text"
                    value={imageTargetRange}
                    onChange={(e) => setImageTargetRange(e.target.value)}
                    placeholder={t("fallbackImage.rangePlaceholder")}
                    disabled={pending}
                    aria-label={t("fallbackImage.rangeLabel")}
                  />
                  <button
                    type="button"
                    className={cn(styles.btn, styles.btnSecondary)}
                    disabled={pending}
                    onClick={applyRangeToSelection}
                  >
                    {t("fallbackImage.selectRange")}
                  </button>
                  <button
                    type="button"
                    className={cn(styles.btn, styles.btnPrimary)}
                    disabled={pending}
                    onClick={handleAttachImage}
                  >
                    {t("fallbackImage.attach", {
                      count:
                        selectedImageQuestionIds.size ||
                        parseQuestionRangeSelection(imageTargetRange, draftMembers).length,
                    })}
                  </button>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginTop: "0.5rem", maxHeight: 120, overflowY: "auto" }}>
                  {draftMembers.map((m) => (
                    <label key={m.questionId} style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: "0.82rem" }}>
                      <input
                        type="checkbox"
                        checked={selectedImageQuestionIds.has(m.questionId)}
                        onChange={() => toggleImageQuestion(m.questionId)}
                      />
                      <span>
                        {m.questionType === "theory" ? "T" : "Q"}
                        {m.sourceNumber ?? m.displayOrder}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            ) : null}

            {imageError ? (
              <p className={styles.errorText} role="alert">
                {imageError}
              </p>
            ) : null}
            {imageStatus ? (
              <p className={styles.hint} role="status">
                {imageStatus}
              </p>
            ) : null}
          </div>
        </details>
      ) : null}
    </section>
  );
}
