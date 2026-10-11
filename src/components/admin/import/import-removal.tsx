"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import common from "@/components/admin/content/admin-content.module.css";
import { AdminDialog } from "@/components/admin/content/exam-paper-ui";
import styles from "@/components/admin/import/import.module.css";
import { adminRoutes } from "@/lib/constants/routes";
import {
  deleteAbandonedImportAction,
  previewImportRemovalAction,
  removeFailedImportAction,
  removeImportBatchAction,
  removeImportItemAction,
  type ImportRemovalPreview,
} from "@/lib/import/import-batch-actions";

const REASONS = ["linked_existing", "not_draft", "used_in_attempt", "other_paper", "other_import", "exam_linked", "paper_published", "paper_archived", "missing"] as const;

export function RemoveFailedImportButton({ batchId }: { batchId: string }) {
  const t = useTranslations("admin.import");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const confirm = () => {
    startTransition(async () => {
      const result = await removeFailedImportAction(batchId);
      if ("error" in result) {
        setError(result.error === "storage" ? t("deleteStorageError") : t("deleteCleanupError"));
        return;
      }
      setOpen(false);
      router.refresh();
    });
  };

  return (
    <>
      <button type="button" className={common.buttonSecondary} data-testid="import-remove-failed" onClick={() => { setError(null); setOpen(true); }}>{t("removeFailed")}</button>
      {open ? (
        <div className={styles.dialog} role="dialog" aria-labelledby="import-failed-title">
          <p id="import-failed-title">{t("removeFailedTitle")}</p>
          <p className={styles.hint}>{t("removeFailedBody")}</p>
          {error ? <p className={styles.error} role="alert">{error}</p> : null}
          <div className={styles.dialogActions}>
            <button type="button" className={common.buttonSecondary} onClick={() => setOpen(false)}>{t("removeCancel")}</button>
            <button type="button" className={common.button} disabled={pending} onClick={confirm}>{pending ? t("removeWorking") : t("removeFailedConfirm")}</button>
          </div>
        </div>
      ) : null}
    </>
  );
}

export function DeleteAbandonedImportButton({ batchId }: { batchId: string }) {
  const t = useTranslations("admin.import");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<ImportRemovalPreview | null>(null);
  const [deleteDrafts, setDeleteDrafts] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const deletable = (preview?.items ?? []).filter((item) => item.disposition === "delete_draft");
  const kept = (preview?.items ?? []).filter((item) => item.reason);

  const openDialog = () => {
    setOpen(true);
    setError(null);
    setPreview(null);
    startTransition(async () => {
      const result = await previewImportRemovalAction(batchId);
      if ("error" in result) setError(t("errors.saveFailed"));
      else setPreview(result.preview);
    });
  };

  const confirm = () => {
    startTransition(async () => {
      const result = await deleteAbandonedImportAction(batchId, deleteDrafts);
      if ("error" in result) {
        setError(result.error === "storage" ? t("deleteStorageError") : t("deleteCleanupError"));
        return;
      }
      setOpen(false);
      router.refresh();
    });
  };

  return (
    <>
      <button type="button" className={common.buttonSecondary} data-testid="import-delete" onClick={openDialog}>{t("deleteImport")}</button>
      {open ? (
        <div className={styles.dialog} role="dialog" aria-labelledby="import-delete-title">
          <p id="import-delete-title">{t("deleteImportTitle")}</p>
          {error ? <p className={styles.error} role="alert">{error}</p> : null}
          {!preview && !error ? <p className={styles.hint}>{t("removeLoading")}</p> : null}
          {preview ? (
            <>
              <p className={styles.hint}>{t("deleteImpact", { filename: preview.filename, count: preview.itemCount })}</p>
              <ul className={styles.warnings}>
                {deletable.map((item) => (
                  <li key={item.itemId}>{t("impactDeletable", { number: item.sourceNumber ?? item.sequence, preview: item.preview })}</li>
                ))}
                {kept.map((item) => (
                  <li key={`${item.itemId}-kept`}>
                    {t("impactKept", {
                      number: item.sourceNumber ?? item.sequence,
                      reason: REASONS.includes(item.reason as (typeof REASONS)[number]) ? t(`keepReasons.${item.reason as (typeof REASONS)[number]}`) : t("keepReasons.missing"),
                    })}
                  </li>
                ))}
              </ul>
              <p className={styles.hint}>{t("deleteKeepsBank")}</p>
              {deletable.length ? (
                <label className={styles.hint}>
                  <input type="checkbox" checked={deleteDrafts} onChange={(event) => setDeleteDrafts(event.currentTarget.checked)} /> {t("deleteDraftsToo", { count: deletable.length })}
                </label>
              ) : null}
            </>
          ) : null}
          <div className={styles.dialogActions}>
            <button type="button" className={common.buttonSecondary} onClick={() => setOpen(false)}>{t("removeCancel")}</button>
            <button type="button" className={common.button} disabled={pending || !preview} onClick={confirm}>
              {pending && preview ? t("deleteWorking") : t("deleteConfirm")}
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}

function useRemoval(batchId: string, itemId?: string) {
  const t = useTranslations("admin.import");
  const [preview, setPreview] = useState<ImportRemovalPreview | null>(null);
  const [deleteDrafts, setDeleteDrafts] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const load = () => {
    setError(null);
    setPreview(null);
    setDeleteDrafts(false);
    startTransition(async () => {
      const result = await previewImportRemovalAction(batchId);
      if ("error" in result) setError(t("errors.saveFailed"));
      else setPreview(result.preview);
    });
  };

  const confirm = () => {
    startTransition(async () => {
      const result = itemId
        ? await removeImportItemAction(itemId, deleteDrafts)
        : await removeImportBatchAction(batchId, deleteDrafts);
      if (result && "error" in result) setError(t("errors.saveFailed"));
    });
  };

  return { preview, deleteDrafts, setDeleteDrafts, error, pending, load, confirm };
}

function RemovalImpact({ removal, itemId }: { removal: ReturnType<typeof useRemoval>; itemId?: string }) {
  const t = useTranslations("admin.import");
  const { preview, error, deleteDrafts, setDeleteDrafts } = removal;
  const items = (preview?.items ?? []).filter((item) => !itemId || item.itemId === itemId);
  const deletable = items.filter((item) => item.disposition === "delete_draft");
  const kept = items.filter((item) => item.reason);
  return (
    <>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      {!preview && !error ? <p className={styles.hint}>{t("removeLoading")}</p> : null}
      {preview ? (
        <>
          <p className={styles.hint}>{t("impactItems", { count: items.length })}</p>
          <ul className={styles.warnings}>
            {deletable.map((item) => (
              <li key={item.itemId}>{t("impactDeletable", { number: item.sourceNumber ?? item.sequence, preview: item.preview })}</li>
            ))}
            {kept.map((item) => (
              <li key={`${item.itemId}-kept`}>
                {t("impactKept", {
                  number: item.sourceNumber ?? item.sequence,
                  reason: REASONS.includes(item.reason as (typeof REASONS)[number]) ? t(`keepReasons.${item.reason as (typeof REASONS)[number]}`) : t("keepReasons.missing"),
                })}
                {item.reason === "not_draft" && item.questionId ? (
                  <> <Link href={`${adminRoutes.questions}/${item.questionId}`}>{t("archiveInBank")}</Link></>
                ) : null}
              </li>
            ))}
          </ul>
          {deletable.length ? (
            <label className={styles.hint}>
              <input type="checkbox" checked={deleteDrafts} onChange={(event) => setDeleteDrafts(event.currentTarget.checked)} /> {t("deleteDraftsToo", { count: deletable.length })}
            </label>
          ) : null}
        </>
      ) : null}
    </>
  );
}

/** Whole-import removal, opened from the batch More actions menu. */
export function ImportRemovalDialog({ batchId, open, onClose }: { batchId: string; open: boolean; onClose: () => void }) {
  const t = useTranslations("admin.import");
  const removal = useRemoval(batchId);
  const { load } = removal;
  const loaded = useRef(false);
  useEffect(() => {
    if (open && !loaded.current) {
      loaded.current = true;
      load();
    }
    if (!open) loaded.current = false;
  }, [open, load]);

  return (
    <AdminDialog open={open} title={t("removeImpactTitle")} onClose={onClose}>
      <div className={styles.dialogBody} data-testid="import-remove-dialog">
        <RemovalImpact removal={removal} />
        <div className={styles.dialogActions}>
          <button type="button" className={common.buttonSecondary} onClick={onClose}>{t("removeCancel")}</button>
          <button type="button" className={common.button} disabled={removal.pending || !removal.preview} onClick={removal.confirm}>
            {removal.pending && removal.preview ? t("removeWorking") : t("removeConfirm")}
          </button>
        </div>
      </div>
    </AdminDialog>
  );
}

export function ImportRemovalButton({
  batchId,
  itemId,
  label,
}: {
  batchId: string;
  itemId?: string;
  label: string;
}) {
  const t = useTranslations("admin.import");
  const [open, setOpen] = useState(false);
  const removal = useRemoval(batchId, itemId);

  return (
    <>
      <button type="button" className={common.buttonSecondary} onClick={() => { setOpen(true); removal.load(); }}>{label}</button>
      {open ? (
        <div className={styles.dialog} role="dialog" aria-labelledby="import-removal-title">
          <p id="import-removal-title">{t("removeImpactTitle")}</p>
          <RemovalImpact removal={removal} itemId={itemId} />
          <div className={styles.dialogActions}>
            <button type="button" className={common.buttonSecondary} onClick={() => setOpen(false)}>{t("removeCancel")}</button>
            <button type="button" className={common.button} disabled={removal.pending || !removal.preview} onClick={removal.confirm}>
              {removal.pending ? t("removeWorking") : t("removeConfirm")}
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
