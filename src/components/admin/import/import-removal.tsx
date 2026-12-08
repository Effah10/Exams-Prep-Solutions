"use client";

import { Loader2, MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import common from "@/components/admin/content/admin-content.module.css";
import { ActionMenu, AdminDialog, ConfirmDialog } from "@/components/admin/content/exam-paper-ui";
import styles from "@/components/admin/import/import.module.css";
import { adminRoutes } from "@/lib/constants/routes";
import {
  archiveImportBatchAction,
  deleteAbandonedImportAction,
  previewImportRemovalAction,
  removeFailedImportAction,
  removeImportBatchAction,
  removeImportItemAction,
  restoreImportBatchAction,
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
    setError(null);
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
      <ConfirmDialog
        open={open}
        title={t("removeFailedTitle")}
        description={t("removeFailedBody")}
        cancelLabel={t("removeCancel")}
        confirmLabel={t("removeFailedConfirm")}
        pendingLabel={t("removeWorking")}
        tone="danger"
        pending={pending}
        error={error}
        onCancel={() => setOpen(false)}
        onConfirm={confirm}
      />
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
    setError(null);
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
      <ConfirmDialog
        open={open}
        title={t("deleteImportTitle")}
        cancelLabel={t("removeCancel")}
        confirmLabel={t("deleteConfirm")}
        pendingLabel={t("deleteWorking")}
        tone="danger"
        pending={pending && Boolean(preview)}
        confirmDisabled={pending || !preview}
        error={error}
        onCancel={() => setOpen(false)}
        onConfirm={confirm}
      >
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
            <p className={styles.hint}>{t("deleteReimportNote")}</p>
            {deletable.length ? (
              <label className={styles.hint}>
                <input type="checkbox" checked={deleteDrafts} disabled={pending} onChange={(event) => setDeleteDrafts(event.currentTarget.checked)} /> {t("deleteDraftsToo", { count: deletable.length })}
              </label>
            ) : null}
          </>
        ) : null}
      </ConfirmDialog>
    </>
  );
}

function useRemoval(batchId: string, itemId?: string) {
  const t = useTranslations("admin.import");
  const router = useRouter();
  const [preview, setPreview] = useState<ImportRemovalPreview | null>(null);
  const [deleteDrafts, setDeleteDrafts] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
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

  const confirm = useCallback((deleteDraft = deleteDrafts, onRemoved?: () => void) => {
    setError(null);
    setRemoving(true);
    startTransition(async () => {
      try {
        const result = itemId
          ? await removeImportItemAction(itemId, deleteDraft)
          : await removeImportBatchAction(batchId, deleteDraft);
        if (result && "error" in result) {
          setError(t("errors.saveFailed"));
          return;
        }
        onRemoved?.();
        if (itemId) router.refresh();
      } finally {
        setRemoving(false);
      }
    });
  }, [batchId, deleteDrafts, itemId, router, startTransition, t]);

  return { preview, deleteDrafts, setDeleteDrafts, error, pending, removing, load, confirm };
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
              <input type="checkbox" checked={deleteDrafts} disabled={removal.pending} onChange={(event) => setDeleteDrafts(event.currentTarget.checked)} /> {t("deleteDraftsToo", { count: deletable.length })}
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
        <p className={styles.hint}>{t("deleteReimportNote")}</p>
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

  return (
    <ConfirmDialog
      open={open}
      title={t("removeFromImport")}
      description={t("removeFromImportHelp")}
      cancelLabel={t("removeCancel")}
      confirmLabel={t("removeConfirm")}
      pendingLabel={t("removeWorking")}
      tone="danger"
      pending={removal.removing}
      confirmDisabled={removal.pending || removal.removing || !removal.preview}
      error={removal.error}
      onCancel={() => { if (!removal.removing) onClose(); }}
      onConfirm={() => removal.confirm(removal.deleteDrafts, onClose)}
    >
      {removal.removing ? (
        <p className={styles.hint} role="status">
          <Loader2 aria-hidden="true" size={16} className={styles.spin} /> {t("removeWorking")}
        </p>
      ) : null}
      <RemovalImpact removal={removal} itemId={itemId} />
    </ConfirmDialog>
  );
}

export function ImportArchiveDialog({
  batchId,
  mode,
  onClose,
}: {
  batchId: string;
  mode: "archive" | "restore";
  onClose: () => void;
}) {
  const t = useTranslations("admin.import");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const restore = mode === "restore";
  return (
    <ConfirmDialog
      open
      title={t(restore ? "restoreImportTitle" : "archiveImportTitle")}
      description={restore ? undefined : t("archiveImportBody")}
      cancelLabel={t("removeCancel")}
      confirmLabel={t(restore ? "restoreImportConfirm" : "archiveImportConfirm")}
      pendingLabel={t("saving")}
      pending={pending}
      error={error}
      onCancel={onClose}
      testId={restore ? "import-restore-dialog" : "import-archive-dialog"}
      onConfirm={() => {
        setError(null);
        startTransition(async () => {
          const result = restore ? await restoreImportBatchAction(batchId) : await archiveImportBatchAction(batchId);
          if ("error" in result && result.error) {
            setError(t(`errors.${result.error}` as "errors.saveFailed"));
            return;
          }
          onClose();
          router.refresh();
        });
      }}
    />
  );
}

export function ImportListMenu({
  batchId,
  removed,
  canEdit,
  canPermanentlyDelete = canEdit,
  staticPreview = null,
  allowCommit = true,
}: {
  batchId: string;
  removed: boolean;
  canEdit: boolean;
  canPermanentlyDelete?: boolean;
  staticPreview?: ImportRemovalPreview | null;
  allowCommit?: boolean;
}) {
  const t = useTranslations("admin.import");
  const [open, setOpen] = useState(false);
  const [permanent, setPermanent] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  if (!canEdit) return null;
  return (
    <>
      <ActionMenu
        label={t("moreActions")}
        trigger={<><MoreHorizontal aria-hidden="true" size={16} /> {t("moreActions")}</>}
        items={[
          removed
            ? {
                key: "restore",
                label: t("restoreImport"),
                onSelect: () => setRestoreOpen(true),
              }
            : {
                key: "archive",
                label: t("archiveImport"),
                onSelect: () => setArchiveOpen(true),
              },
          ...(canPermanentlyDelete
            ? [{
                key: "delete",
                label: removed ? t("deleteImportPermanent") : t("deleteImport"),
                hint: removed ? t("deleteKeepsBank") : t("deleteChoicesBody"),
                tone: "danger" as const,
                onSelect: () => {
                  if (removed) setPermanent(true);
                  else setOpen(true);
                },
              }]
            : []),
        ]}
      />
      <ImportRemovalDialog batchId={batchId} open={open} onClose={() => setOpen(false)} staticPreview={staticPreview} allowCommit={allowCommit} />
      {permanent ? <PermanentImportDelete batchId={batchId} onClose={() => setPermanent(false)} /> : null}
      {archiveOpen ? <ImportArchiveDialog batchId={batchId} mode="archive" onClose={() => setArchiveOpen(false)} /> : null}
      {restoreOpen ? <ImportArchiveDialog batchId={batchId} mode="restore" onClose={() => setRestoreOpen(false)} /> : null}
    </>
  );
}

function PermanentImportDelete({ batchId, onClose }: { batchId: string; onClose: () => void }) {
  const t = useTranslations("admin.import");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportRemovalPreview | null>(null);
  const [pending, startTransition] = useTransition();
  useEffect(() => {
    startTransition(async () => {
      const result = await previewImportRemovalAction(batchId);
      if ("error" in result) setError(t("errors.saveFailed"));
      else setPreview(result.preview);
    });
  }, [batchId, startTransition, t]);
  const protectedItems = (preview?.items ?? []).filter((item) => item.reason);
  return (
    <ConfirmDialog
      open
      title={t("deleteImportPermanentTitle")}
      description={`${t("deleteKeepsBank")} ${t("deleteReimportNote")}`}
      cancelLabel={t("removeCancel")}
      confirmLabel={t("deleteImportPermanentConfirm")}
      pendingLabel={t("deleteWorking")}
      tone="danger"
      pending={pending}
      confirmDisabled={pending || !preview}
      error={error}
      onCancel={onClose}
      onConfirm={() => {
        setError(null);
        startTransition(async () => {
          const result = await deleteAbandonedImportAction(batchId, false);
          if ("error" in result) {
            setError(
              result.error === "storage"
                ? t("deleteStorageError")
                : result.error === "cleanup"
                  ? `${t("deleteCleanupError")} ${t("deleteUnavailableUseArchive")}`
                  : t("deleteCleanupError"),
            );
            return;
          }
          onClose();
          router.refresh();
        });
      }}
    >
      {!preview && !error ? <p className={styles.hint}>{t("removeLoading")}</p> : null}
      {protectedItems.length ? (
        <ul className={styles.warnings} data-testid="import-delete-protected">
          {protectedItems.map((item) => (
            <li key={`${item.itemId}-kept`}>
              {t("impactKept", {
                number: item.sourceNumber ?? item.sequence,
                reason: REASONS.includes(item.reason as (typeof REASONS)[number])
                  ? t(`keepReasons.${item.reason as (typeof REASONS)[number]}`)
                  : t("keepReasons.missing"),
              })}
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.hint}>{t("deleteKeepsBank")}</p>
      )}
    </ConfirmDialog>
  );
}

export function ImportRemovalButton({
  batchId,
  itemId,
  label,
  onRemoved,
}: {
  batchId: string;
  itemId?: string;
  label?: string;
  onRemoved?: () => void;
}) {
  const t = useTranslations("admin.import");
  const [open, setOpen] = useState(false);
  const removal = useRemoval(batchId, itemId);
  const buttonLabel = label ?? t("removeFromImport");

  return (
    <>
      <button
        type="button"
        className={common.buttonSecondary}
        disabled={removal.removing}
        onClick={() => { setOpen(true); removal.load(); }}
      >
        {buttonLabel}
      </button>
      <ConfirmDialog
        open={open}
        title={itemId ? t("removeFromImport") : t("removeImpactTitle")}
        description={itemId ? t("removeFromImportHelp") : undefined}
        cancelLabel={t("removeCancel")}
        confirmLabel={t("removeConfirm")}
        pendingLabel={t("removeWorking")}
        tone="danger"
        pending={removal.removing}
        confirmDisabled={removal.pending || removal.removing || !removal.preview}
        error={removal.error}
        onCancel={() => { if (!removal.removing) setOpen(false); }}
        onConfirm={() => removal.confirm(removal.deleteDrafts, () => {
          onRemoved?.();
          setOpen(false);
        })}
      >
        {removal.removing ? (
          <p className={styles.hint} role="status">
            <Loader2 aria-hidden="true" size={16} className={styles.spin} /> {t("removeWorking")}
          </p>
        ) : null}
        <RemovalImpact removal={removal} itemId={itemId} />
      </ConfirmDialog>
    </>
  );
}
