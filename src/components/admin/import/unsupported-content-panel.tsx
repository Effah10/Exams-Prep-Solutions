"use client";

import { useEffect, useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import common from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/import/import.module.css";
import type { ImportWorkingAsset } from "@/lib/import/batch-rules";
import type { ImportBatchItemRecord } from "@/lib/import/import-batch-supabase";
import type { ImportSaveError } from "@/lib/import/rpc-errors";
import {
  attachTheoryUnsupportedReplacementAction,
  adoptTheoryRecoveredUnsupportedAction,
  deferImportUnsupportedAction,
  previewTheoryUnsupportedRecoveredAction,
  reassignImportUnsupportedParagraphAction,
  reopenImportUnsupportedAction,
  resolveTheoryUnsupportedBlankAction,
} from "@/lib/import/theory-import-actions";
import { resolveUnsupportedDestination, type UnsupportedField } from "@/lib/import/unsupported-destination";
import {
  isImportWarningResolved,
  isUnsupportedContentDeferred,
  unsupportedContentResolutionKey,
  warningInstanceKey,
  warningParagraphs,
} from "@/lib/import/warning-identity";
import { signImportAssetAction } from "@/lib/import/import-batch-actions";
import { AssetLightbox } from "@/components/admin/import/asset-lightbox";

export type UnsupportedResolveResult = {
  updatedAt: string;
  reviewState?: string;
  resolvedWarnings: string[];
  asset?: ImportWorkingAsset;
  /** When reassignment moved the warning to another item. */
  reassignedToItemId?: string;
};

type PanelT = ReturnType<typeof useTranslations<"admin.import">>;

async function fileFromClipboard(): Promise<File | null> {
  if (!navigator.clipboard?.read) return null;
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const type = item.types.find((value) => value.startsWith("image/"));
      if (!type) continue;
      const blob = await item.getType(type);
      const extension = type.split("/")[1] || "png";
      return new File([blob], `pasted-image.${extension}`, { type });
    }
  } catch {
    return null;
  }
  return null;
}

export function UnsupportedContentPanel({
  item,
  warnings,
  resolvedWarnings,
  assets,
  siblings = [],
  locked,
  getUpdatedAt,
  onError,
  onResolved,
  t,
}: {
  item: ImportBatchItemRecord;
  warnings: ImportBatchItemRecord["warnings"];
  resolvedWarnings: string[];
  assets: ImportWorkingAsset[];
  siblings?: ImportBatchItemRecord[];
  locked: boolean;
  getUpdatedAt: () => string;
  onError: (code: ImportSaveError) => void;
  onResolved: (result: UnsupportedResolveResult) => void;
  t: PanelT;
}) {
  const [pending, startTransition] = useTransition();
  const [previews, setPreviews] = useState<Record<number, string>>({});
  const [enlarged, setEnlarged] = useState<string | null>(null);
  const [pasteError, setPasteError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const next: Record<number, string> = {};
      for (const warning of warnings) {
        for (const paragraph of warningParagraphs(warning)) {
          const attached = assets.find((asset) => asset.paragraph === paragraph && asset.storagePath);
          if (attached?.storagePath) {
            const signed = await signImportAssetAction(attached.storagePath);
            if (!cancelled && signed && "url" in signed) next[paragraph] = signed.url;
            continue;
          }
          const recovered = await previewTheoryUnsupportedRecoveredAction(item.id, paragraph);
          if (!cancelled && recovered && "url" in recovered) next[paragraph] = recovered.url;
        }
      }
      if (!cancelled) setPreviews(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [item.id, warnings, assets]);

  const uploadReplacement = (paragraph: number, file: File, field: UnsupportedField) => {
    const fd = new FormData();
    fd.set("file", file);
    startTransition(async () => {
      const result = await attachTheoryUnsupportedReplacementAction(item.id, getUpdatedAt(), paragraph, fd, field);
      if ("error" in result) onError(result.error);
      else {
        if (result.previewUrl) setPreviews((current) => ({ ...current, [paragraph]: result.previewUrl! }));
        onResolved(result);
      }
    });
  };

  return (
    <section
      className={styles.theoryCard}
      data-testid={item.itemKind === "theory" ? "theory-unsupported-panel" : "import-unsupported-panel"}
      id={item.itemKind === "theory" ? "theory-unsupported-panel" : "import-unsupported-panel"}
    >
      <header className={styles.theoryCardHead}>
        <h3>{t("unsupportedReplaceTitle")}</h3>
      </header>
      <p className={styles.hint}>{t("unsupportedReplaceHelp")}</p>
      {pasteError ? (
        <p className={styles.error} role="alert">
          {pasteError}
        </p>
      ) : null}
      <ul className={styles.assetList}>
        {warnings.map((warning, index) => {
          const paragraphs = warningParagraphs(warning);
          const paragraph = paragraphs[0];
          const key = warningInstanceKey(warning, index, "unsupported");
          const resolved = isImportWarningResolved(warning, resolvedWarnings);
          const deferred = isUnsupportedContentDeferred(warning, resolvedWarnings);
          const preview = paragraph != null ? previews[paragraph] : null;
          const attached = paragraph != null ? assets.find((asset) => asset.paragraph === paragraph) : null;
          const destination =
            paragraph != null ? resolveUnsupportedDestination(item, paragraph, siblings, assets) : null;
          const fieldLabel =
            destination?.field === "explanation"
              ? t("unsupportedFieldExplanation")
              : destination?.field === "prompt"
                ? t("unsupportedFieldPrompt")
                : t("unsupportedFieldQuestion");
          const blankResolved = resolved && !preview && !attached?.storagePath;
          return (
            <li
              key={key}
              className={styles.assetCard}
              data-testid={`${item.itemKind === "theory" ? "theory" : "import"}-unsupported-${paragraph ?? index}`}
              data-warning-key={key}
              data-media-state={resolved ? (blankResolved ? "blank" : "resolved") : deferred ? "later" : "open"}
            >
              {paragraph != null ? (
                <h4
                  className={styles.theoryMeta}
                  data-testid={`${item.itemKind === "theory" ? "theory" : "import"}-unsupported-label-${paragraph}`}
                >
                  {/diagram/i.test(warning.message || "")
                    ? t("unsupportedDiagramLabel", { paragraph })
                    : t("unsupportedParagraphLabel", { paragraph })}
                </h4>
              ) : null}
              {destination ? (
                <p
                  className={styles.hint}
                  data-testid={paragraph != null ? `${item.itemKind === "theory" ? "theory" : "import"}-unsupported-destination-${paragraph}` : undefined}
                >
                  {t("unsupportedDestination", {
                    question: destination.sourceNumber != null ? String(destination.sourceNumber) : "—",
                    field: fieldLabel,
                  })}
                  {destination.preview ? ` · ${destination.preview}` : null}
                </p>
              ) : null}
              {!resolved && !deferred ? (
                <p className={styles.error} role="alert">
                  {warning.message || warning.code}
                </p>
              ) : null}
              {resolved ? (
                <p className={styles.theoryNote}>
                  <span className={styles.statusTag} data-status="saved" data-testid={blankResolved ? "unsupported-reviewed-without-image" : "unsupported-resolved"}>
                    {blankResolved ? t("unsupportedReviewedWithoutImage") : t("unsupportedResolved")}
                  </span>
                  {attached?.staffReplacement ? ` · ${t("assetReplaced")}` : attached?.recovered ? ` · ${t("assetRecovered")}` : null}
                </p>
              ) : null}
              {deferred ? (
                <p className={styles.theoryNote}>
                  <span className={styles.statusTag} data-status="pending" data-testid="unsupported-add-later">
                    {t("unsupportedAddedLater")}
                  </span>
                  {" · "}
                  {t("unsupportedLaterStillRequired")}
                </p>
              ) : null}
              {preview ? (
                <button
                  type="button"
                  className={styles.assetThumb}
                  onClick={() => setEnlarged(preview)}
                  aria-label={t("assetEnlarge")}
                  data-testid={
                    paragraph != null ? `${item.itemKind === "theory" ? "theory" : "import"}-unsupported-preview-${paragraph}` : undefined
                  }
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={preview} alt={attached?.alt || t("assetsTitle")} />
                </button>
              ) : !resolved && !deferred ? (
                <p className={styles.hint}>{t("unsupportedPreviewPending")}</p>
              ) : null}
              {paragraph != null && !locked ? (
                <div className={styles.sectionActions}>
                  {resolved || deferred ? (
                    <>
                      <button
                        type="button"
                        className={common.buttonSecondary}
                        disabled={pending}
                        data-testid={`${item.itemKind === "theory" ? "theory" : "import"}-unsupported-reopen-${paragraph}`}
                        onClick={() => {
                          startTransition(async () => {
                            const result = await reopenImportUnsupportedAction(item.id, getUpdatedAt(), paragraph);
                            if ("error" in result) onError(result.error);
                            else onResolved(result);
                          });
                        }}
                      >
                        {t("unsupportedReopen")}
                      </button>
                      <label className={styles.confirmCheck}>
                        <span>{t("unsupportedReplaceAgain")}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/gif,image/bmp,image/webp,.png,.jpg,.jpeg,.gif,.bmp,.webp"
                          disabled={pending}
                          data-testid={`${item.itemKind === "theory" ? "theory" : "import"}-unsupported-replace-${paragraph}`}
                          onChange={(event) => {
                            const file = event.currentTarget.files?.[0];
                            event.currentTarget.value = "";
                            if (file && destination) uploadReplacement(paragraph, file, destination.field);
                          }}
                        />
                      </label>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className={common.buttonSecondary}
                        disabled={pending}
                        data-testid={`${item.itemKind === "theory" ? "theory" : "import"}-unsupported-paste-${paragraph}`}
                        onClick={() => {
                          setPasteError(null);
                          startTransition(async () => {
                            const file = await fileFromClipboard();
                            if (!file || !destination) {
                              setPasteError(t("unsupportedPasteUnavailable"));
                              return;
                            }
                            uploadReplacement(paragraph, file, destination.field);
                          });
                        }}
                      >
                        {t("unsupportedPasteImage")}
                      </button>
                      <label className={styles.confirmCheck}>
                        <span>{t("unsupportedUploadImage")}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/gif,image/bmp,image/webp,.png,.jpg,.jpeg,.gif,.bmp,.webp"
                          disabled={pending}
                          data-testid={`${item.itemKind === "theory" ? "theory" : "import"}-unsupported-upload-${paragraph}`}
                          onChange={(event) => {
                            const file = event.currentTarget.files?.[0];
                            event.currentTarget.value = "";
                            if (file && destination) uploadReplacement(paragraph, file, destination.field);
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        className={common.buttonSecondary}
                        disabled={pending || !preview || Boolean(attached?.storagePath)}
                        data-testid={`${item.itemKind === "theory" ? "theory" : "import"}-unsupported-adopt-${paragraph}`}
                        onClick={() => {
                          startTransition(async () => {
                            const result = await adoptTheoryRecoveredUnsupportedAction(item.id, getUpdatedAt(), paragraph);
                            if ("error" in result) onError(result.error);
                            else {
                              if (result.previewUrl) setPreviews((current) => ({ ...current, [paragraph]: result.previewUrl! }));
                              onResolved(result);
                            }
                          });
                        }}
                      >
                        {t("unsupportedAdoptRecovered")}
                      </button>
                      <button
                        type="button"
                        className={common.buttonSecondary}
                        disabled={pending}
                        data-testid={`${item.itemKind === "theory" ? "theory" : "import"}-unsupported-blank-${paragraph}`}
                        onClick={() => {
                          startTransition(async () => {
                            const result = await resolveTheoryUnsupportedBlankAction(item.id, getUpdatedAt(), paragraph);
                            if ("error" in result) onError(result.error);
                            else onResolved(result);
                          });
                        }}
                      >
                        {t("unsupportedNoImageNeeded")}
                      </button>
                      <button
                        type="button"
                        className={common.buttonSecondary}
                        disabled={pending}
                        data-testid={`${item.itemKind === "theory" ? "theory" : "import"}-unsupported-later-${paragraph}`}
                        onClick={() => {
                          startTransition(async () => {
                            const result = await deferImportUnsupportedAction(item.id, getUpdatedAt(), paragraph);
                            if ("error" in result) onError(result.error);
                            else onResolved(result);
                          });
                        }}
                      >
                        {t("unsupportedAddLater")}
                      </button>
                      {destination?.suggestedItemId && destination.suggestedField ? (
                        <button
                          type="button"
                          className={common.buttonSecondary}
                          disabled={pending}
                          data-testid={`import-unsupported-reassign-${paragraph}`}
                          onClick={() => {
                            startTransition(async () => {
                              const result = await reassignImportUnsupportedParagraphAction(
                                item.id,
                                getUpdatedAt(),
                                paragraph,
                                destination.suggestedItemId!,
                                destination.suggestedField === "explanation" ? "explanation" : "question",
                              );
                              if ("error" in result) onError(result.error);
                              else {
                                onResolved({
                                  updatedAt: result.updatedAt,
                                  reviewState: result.reviewState,
                                  resolvedWarnings: result.resolvedWarnings,
                                  reassignedToItemId: result.targetItemId,
                                });
                              }
                            });
                          }}
                        >
                          {t("unsupportedAssignToQuestion", {
                            question: String(destination.suggestedSourceNumber ?? ""),
                          })}
                        </button>
                      ) : null}
                    </>
                  )}
                </div>
              ) : null}
              {paragraph != null ? (
                <p className={styles.hint} hidden>
                  {unsupportedContentResolutionKey(paragraph)}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
      {enlarged ? <AssetLightbox src={enlarged} closeLabel={t("assetClose")} onClose={() => setEnlarged(null)} /> : null}
    </section>
  );
}
