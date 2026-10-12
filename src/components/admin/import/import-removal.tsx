"use client";

import { MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import common from "@/components/admin/content/admin-content.module.css";
import { ActionMenu, AdminDialog } from "@/components/admin/content/exam-paper-ui";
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

  const load = useCallback(() => {
    setError(null);
    setPreview(null);
    setDeleteDrafts(false);
    startTransition(async () => {
      const result = await previewImportRemovalAction(batchId);
      if ("error" in result) setError(t("errors.saveFailed"));
      else setPreview(result.preview);
    });
  }, [batchId, startTransition, t]);

  const confirm = useCallback((deleteDraft = deleteDrafts) => {
    startTransition(async () => {
      const result = itemId
        ? await removeImportItemAction(itemId, deleteDraft)
        : await removeImportBatchAction(batchId, deleteDraft);
      if (result && "error" in result) setError(t("errors.saveFailed"));
    });
  }, [batchId, deleteDrafts, itemId, startTransition, t]);

  return { preview, deleteDrafts, setDeleteDrafts, error, pending, load, confirm };
}

function removalCounts(removal: ReturnType<typeof useRemoval>, itemId?: string) {
  const items = (removal.preview?.items ?? []).filter((item) => !itemId || item.itemId === itemId);
  return {
    items,
    deletable: items.filter((item) => item.disposition === "delete_draft"),
    kept: items.filter((item) => item.reason),
  };
}

function RemovalImpact({ removal, itemId, choices = false }: { removal: ReturnType<typeof useRemoval>; itemId?: string; choices?: boolean }) {
  const t = useTranslations("admin.import");
  const { preview, error, deleteDrafts, setDeleteDrafts } = removal;
  const { items, deletable, kept } = removalCounts(removal, itemId);
  return (
    <>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      {!preview && !error ? <p className={styles.hint}>{t("removeLoading")}</p> : null}
      {preview ? (
        <>
          {choices ? (
            <div className={styles.deleteSummary} data-testid="import-delete-summary">
              <p>{t("deletePreviewItems", { count: items.length })}</p>
              <p>{t("deletePreviewDrafts", { count: deletable.length })}</p>
              <p>{t("deletePreviewKept", { count: kept.length })}</p>
            </div>
          ) : (
            <p className={styles.hint}>{t("impactItems", { count: items.length })}</p>
          )}
          <ul className={styles.warnings}>
            {choices ? null : deletable.map((item) => (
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
          {!choices && deletable.length ? (
            <label className={styles.hint}>
              <input type="checkbox" checked={deleteDrafts} onChange={(event) => setDeleteDrafts(event.currentTarget.checked)} /> {t("deleteDraftsToo", { count: deletable.length })}
            </label>
          ) : null}
        </>
      ) : null}
    </>
  );
}

/** Whole-import removal, opened from the batch or list More actions menu. */
export function ImportRemovalDialog({
  batchId,
  open,
  onClose,
  staticPreview = null,
  allowCommit = true,
}: {
  batchId: string;
  open: boolean;
  onClose: () => void;
  staticPreview?: ImportRemovalPreview | null;
  allowCommit?: boolean;
}) {
  const t = useTranslations("admin.import");
  const removal = useRemoval(batchId);
  const { load } = removal;
  const loaded = useRef(false);
  useEffect(() => {
    if (!open) {
      loaded.current = false;
      return;
    }
    if (staticPreview || loaded.current) return;
    loaded.current = true;
    load();
  }, [open, load, staticPreview]);

  const counts = removalCounts(staticPreview ? { ...removal, preview: staticPreview } : removal);
  const shown = staticPreview ? { ...removal, preview: staticPreview } : removal;

  return (
    <AdminDialog open={open} title={t("deleteChoicesTitle")} description={t("deleteChoicesBody")} onClose={onClose}>
      <div className={styles.dialogBody} data-testid="import-remove-dialog">
        <RemovalImpact removal={shown} choices />
        <div className={styles.choiceStack}>
          <button
            type="button"
            className={common.buttonSecondary}
            data-testid="import-delete-only"
            disabled={shown.pending || !shown.preview}
            onClick={() => {
              if (!allowCommit) {
                onClose();
                return;
              }
              removal.confirm(false);
            }}
          >
            <span>{shown.pending ? t("removeWorking") : t("removeImportOnly")}</span>
            <span className={styles.choiceHelp}>{t("removeImportOnlyHelp")}</span>
          </button>
          <button
            type="button"
            className={common.button}
            data-testid="import-delete-drafts"
            disabled={shown.pending || !shown.preview || counts.deletable.length === 0}
            title={counts.deletable.length === 0 ? t("removeImportAndDraftsHelp") : undefined}
            onClick={() => {
              if (!allowCommit) {
                onClose();
                return;
              }
              removal.confirm(true);
            }}
          >
            <span>{t("removeImportAndDrafts")}</span>
            <span className={styles.choiceHelp}>{t("removeImportAndDraftsHelp")}</span>
          </button>
        </div>
        <div className={styles.dialogActions}>
          <button type="button" className={common.buttonSecondary} onClick={onClose}>{t("removeCancel")}</button>
        </div>
      </div>
    </AdminDialog>
  );
}

export function ImportItemRemovalDialog({
  batchId,
  itemId,
  open,
  onClose,
}: {
  batchId: string;
  itemId: string;
  open: boolean;
  onClose: () => void;
}) {
  const t = useTranslations("admin.import");
  const removal = useRemoval(batchId, itemId);
  const { load } = removal;
  const loaded = useRef(false);
  useEffect(() => {
    if (!open) {
      loaded.current = false;
      return;
    }
    if (loaded.current) return;
    loaded.current = true;
    load();
  }, [open, load]);

  if (!open) return null;
  return (
    <div className={styles.dialog} role="dialog" aria-labelledby="import-removal-title">
      <p id="import-removal-title">{t("removeFromImport")}</p>
      <p className={styles.hint}>{t("removeFromImportHelp")}</p>
      <RemovalImpact removal={removal} itemId={itemId} />
      <div className={styles.dialogActions}>
        <button type="button" className={common.buttonSecondary} onClick={onClose}>{t("removeCancel")}</button>
        <button type="button" className={common.button} disabled={removal.pending || !removal.preview} onClick={() => removal.confirm()}>
          {removal.pending ? t("removeWorking") : t("removeConfirm")}
        </button>
      </div>
    </div>
  );
}

export function ImportListMenu({
  batchId,
  removed,
  canEdit,
  staticPreview = null,
  allowCommit = true,
}: {
  batchId: string;
  removed: boolean;
  canEdit: boolean;
  staticPreview?: ImportRemovalPreview | null;
  allowCommit?: boolean;
}) {
  const t = useTranslations("admin.import");
  const [open, setOpen] = useState(false);
  const [permanent, setPermanent] = useState(false);
  if (!canEdit) return null;
  return (
    <>
      <ActionMenu
        label={t("moreActions")}
        trigger={<><MoreHorizontal aria-hidden="true" size={16} /> {t("moreActions")}</>}
        items={[{
          key: "delete",
          label: t("deleteImport"),
          hint: removed ? t("deleteKeepsBank") : t("deleteChoicesBody"),
          tone: "danger",
          onSelect: () => {
            if (removed) setPermanent(true);
            else setOpen(true);
          },
        }]}
      />
      <ImportRemovalDialog batchId={batchId} open={open} onClose={() => setOpen(false)} staticPreview={staticPreview} allowCommit={allowCommit} />
      {permanent ? <PermanentImportDelete batchId={batchId} onClose={() => setPermanent(false)} /> : null}
    </>
  );
}

function PermanentImportDelete({ batchId, onClose }: { batchId: string; onClose: () => void }) {
  const t = useTranslations("admin.import");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <div className={styles.dialog} role="dialog" aria-labelledby="import-permanent-title">
      <p id="import-permanent-title">{t("deleteImportTitle")}</p>
      <p className={styles.hint}>{t("deleteKeepsBank")}</p>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      <div className={styles.dialogActions}>
        <button type="button" className={common.buttonSecondary} onClick={onClose}>{t("removeCancel")}</button>
        <button
          type="button"
          className={common.button}
          disabled={pending}
          onClick={() => {
            startTransition(async () => {
              const result = await deleteAbandonedImportAction(batchId, false);
              if ("error" in result) {
                setError(result.error === "storage" ? t("deleteStorageError") : t("deleteCleanupError"));
                return;
              }
              onClose();
              router.refresh();
            });
          }}
        >
          {pending ? t("deleteWorking") : t("deleteConfirm")}
        </button>
      </div>
    </div>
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
            <button type="button" className={common.button} disabled={removal.pending || !removal.preview} onClick={() => removal.confirm()}>
              {removal.pending ? t("removeWorking") : t("removeConfirm")}
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
