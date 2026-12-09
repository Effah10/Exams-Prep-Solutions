"use client";

import { createContext, useContext, useState, useTransition, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { ConfirmDialog } from "@/components/admin/content/exam-paper-ui";
import {
  archiveImportBatchAction,
  cleanupImportShellsAction,
  hideImportsFromHistoryAction,
  restoreImportBatchAction,
} from "@/lib/import/import-batch-actions";
import common from "@/components/admin/content/admin-content.module.css";
import styles from "./import.module.css";

type Document = { id: string; name: string };
type BulkOutcome =
  | "removed_from_history"
  | "permanently_deleted"
  | "archived"
  | "restored"
  | "protected"
  | "failed"
  | "unchanged";
type BulkResult = {
  kind: "hide" | "delete" | "archive" | "restore";
  items: Array<Document & { outcome: BulkOutcome; reason?: string; detail?: string }>;
};
const SHELL_PROTECT_REASONS = ["has_items", "has_answers", "has_paper", "has_storage", "has_sections", "not_abandoned", "not_owner", "unknown"] as const;

function shellProtectLabel(
  t: ReturnType<typeof useTranslations<"admin.import">>,
  reason?: string,
  fallback?: string,
) {
  if (reason && SHELL_PROTECT_REASONS.includes(reason as (typeof SHELL_PROTECT_REASONS)[number])) {
    return t(`shellProtectReasons.${reason as (typeof SHELL_PROTECT_REASONS)[number]}`);
  }
  return fallback ?? t("shellProtectReasons.unknown");
}

function outcomeLabel(
  t: ReturnType<typeof useTranslations<"admin.import">>,
  outcome: BulkOutcome,
  reason?: string,
  protectedFallback?: string,
) {
  switch (outcome) {
    case "removed_from_history":
      return t("bulkOutcomes.removed_from_history");
    case "permanently_deleted":
      return t("bulkOutcomes.permanently_deleted");
    case "archived":
      return t("bulkOutcomes.archived");
    case "restored":
      return t("bulkOutcomes.restored");
    case "protected":
      return shellProtectLabel(t, reason, protectedFallback);
    case "failed":
      return t("errors.saveFailed");
    default:
      return t("bulkOutcomes.unchanged");
  }
}

function summarizeBulk(result: BulkResult, t: ReturnType<typeof useTranslations<"admin.import">>) {
  const counts = {
    removed_from_history: 0,
    permanently_deleted: 0,
    archived: 0,
    restored: 0,
    protected: 0,
    failed: 0,
    unchanged: 0,
  };
  for (const item of result.items) counts[item.outcome] += 1;
  const parts = (Object.keys(counts) as Array<keyof typeof counts>)
    .filter((key) => counts[key] > 0)
    .map((key) => t(`bulkSummary.${key}`, { count: counts[key] }));
  return parts.length ? parts.join(" · ") : t("bulkSummary.nothingChanged");
}
const Selection = createContext<{
  chosen: Set<string>;
  toggle: (id: string) => void;
  pending: boolean;
  enabled: boolean;
  toggleMode: () => void;
} | null>(null);

export function ImportWorkspaceCheckbox({ id, name }: { id: string; name: string }) {
  const selection = useContext(Selection);
  if (!selection?.enabled) return null;
  return <input type="checkbox" aria-label={name} checked={selection.chosen.has(id)}
    onChange={() => selection.toggle(id)} disabled={selection.pending} />;
}

export function ImportWorkspaceSelectButton() {
  const selection = useContext(Selection);
  const t = useTranslations("admin.import");
  if (!selection) return null;
  return <button type="button" className={common.buttonQuiet} aria-pressed={selection.enabled} disabled={selection.pending}
    onClick={selection.toggleMode}>{selection.enabled ? t("centreDone") : t("centreSelect")}</button>;
}

export function ImportWorkspaceSelection({
  groups, archived, canDelete, labels, toolbar, pageKey, children,
}: {
  groups: Array<{ id: string; documents: Document[] }>;
  archived: boolean;
  canDelete: boolean;
  labels: { selectAll: string; selected: string[]; updated: string; restoreBody: string;
    deleteBody: string; eligible: string; protected: string; clearPage: string };
  children: ReactNode;
  toolbar?: ReactNode;
  pageKey?: string;
}) {
  const t = useTranslations("admin.import");
  const router = useRouter();
  const [chosen, setChosen] = useState(new Set<string>());
  const [enabled, setEnabled] = useState(false);
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<BulkResult | null>(null);
  const [deletePreview, setDeletePreview] = useState<Array<Document & { eligible: boolean; reason?: string }> | null>(null);
  const [hideOpen, setHideOpen] = useState(false);
  const [error, setError] = useState(false);
  const [scope, setScope] = useState(pageKey);
  const [pending, submit] = useTransition();
  if (scope !== pageKey) {
    setScope(pageKey);
    setChosen(new Set());
    setEnabled(false);
    setOpen(false);
    setDeletePreview(null);
    setResults(null);
    setError(false);
  }
  const selected = groups.filter((group) => chosen.has(group.id));
  const documents = [...new Map(selected.flatMap((group) => group.documents).map((doc) => [doc.id, doc])).values()];
  const label = archived ? t("restoreImport") : t("archiveImport");

  function previewDelete(targets: Document[]) {
    setError(false);
    submit(async () => {
      const result = await cleanupImportShellsAction(targets.map((doc) => doc.id), false)
        .catch(() => ({ error: "saveFailed" as const }));
      if ("error" in result) {
        setError(true);
        return;
      }
      setDeletePreview(targets.map((doc) => {
        const entry = result.outcomes.find((row) => row.id === doc.id);
        return {
          ...doc,
          eligible: entry?.outcome === "eligible",
          reason: entry?.outcome === "protected" ? entry.reason : undefined,
        };
      }));
    });
  }

  function hideFromHistory() {
    setError(false);
    submit(async () => {
      const targets = documents;
      const result = await hideImportsFromHistoryAction(targets.map((doc) => doc.id))
        .catch(() => ({ error: "saveFailed" as const }));
      if ("error" in result) {
        setError(true);
        return;
      }
      const outcomes = Array.isArray(result.outcomes) ? result.outcomes : [];
      setResults({
        kind: "hide",
        items: targets.map((doc) => {
          const entry = outcomes.find((row) => row.id === doc.id);
          const code = entry?.outcome;
          if (code === "hidden") return { ...doc, outcome: "removed_from_history" as const };
          if (code === "skipped") {
            return {
              ...doc,
              outcome: "unchanged" as const,
              detail: t("bulkUnchanged.notEligibleForHistoryHide"),
            };
          }
          return { ...doc, outcome: "failed" as const };
        }),
      });
      setChosen(new Set());
      setHideOpen(false);
      router.refresh();
    });
  }

  function confirmDelete() {
    const selectedPreview = deletePreview ?? [];
    const eligible = selectedPreview.filter((doc) => doc.eligible);
    const protectedRows = selectedPreview.filter((doc) => !doc.eligible);
    setError(false);
    submit(async () => {
      const result = eligible.length
        ? await cleanupImportShellsAction(eligible.map((doc) => doc.id), true)
            .catch(() => ({ error: "saveFailed" as const }))
        : { outcomes: [] as Array<{ id: string; outcome: "eligible" | "deleted" | "protected"; reason?: string }> };
      if ("error" in result) {
        setError(true);
        return;
      }
      const deleted = new Map(result.outcomes.map((entry) => [entry.id, entry]));
      setResults({
        kind: "delete",
        items: [
          ...eligible.map((doc) => {
            const entry = deleted.get(doc.id);
            if (entry?.outcome === "deleted") return { ...doc, outcome: "permanently_deleted" as const };
            if (entry?.outcome === "protected") {
              return { ...doc, outcome: "protected" as const, reason: entry.reason };
            }
            return { ...doc, outcome: "failed" as const };
          }),
          ...protectedRows.map((doc) => ({
            ...doc,
            outcome: "protected" as const,
            reason: doc.reason,
            detail: t("bulkUnchanged.stillProtected"),
          })),
        ],
      });
      setDeletePreview(null);
      setChosen(new Set());
      router.refresh();
    });
  }

  function toggle(id: string) {
    setChosen((previous) => {
      const next = new Set(previous);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function apply() {
    submit(async () => {
      const action = archived ? restoreImportBatchAction : archiveImportBatchAction;
      const items = [];
      for (const doc of documents) {
        const result = await action(doc.id).catch(() => ({ error: "saveFailed" }));
        items.push({
          ...doc,
          outcome: ("ok" in result
            ? archived
              ? "restored"
              : "archived"
            : "failed") as BulkOutcome,
        });
      }
      setResults({ kind: archived ? "restore" : "archive", items });
      setChosen(new Set());
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <Selection.Provider value={{ chosen, toggle, pending, enabled, toggleMode: () => {
      setEnabled(!enabled);
      setChosen(new Set());
    } }}>
      {toolbar}
      {enabled && groups.length > 0 ? (
        <div className={styles.centreBulk}>
          <label>
            <input type="checkbox" aria-label={labels.selectAll} checked={selected.length === groups.length} disabled={pending}
              onChange={(event) => setChosen(event.target.checked ? new Set(groups.map((group) => group.id)) : new Set())} />
            {labels.selectAll}
          </label>
          <span aria-live="polite">{labels.selected[selected.length]}</span>
          {documents.length ? <button type="button" className={common.buttonSecondary} disabled={pending} onClick={() => setOpen(true)}>
            {label}
          </button> : null}
          {archived && documents.length ? (
            <button type="button" className={common.buttonSecondary} disabled={pending} onClick={() => setHideOpen(true)}>
              {t("removeFromHistory")}
            </button>
          ) : null}
          {archived && canDelete ? (
            <>
              {documents.length ? (
                <button type="button" className={common.buttonSecondary} disabled={pending} onClick={() => previewDelete(documents)}>
                  {t("deleteImportPermanent")}
                </button>
              ) : null}
              <button type="button" className={common.buttonSecondary} disabled={pending} onClick={() => previewDelete(groups.flatMap((group) => group.documents))}>{labels.clearPage}</button>
            </>
          ) : null}
        </div>
      ) : null}
      {error && !deletePreview ? <p role="alert">{t("errors.saveFailed")}</p> : null}
      {results ? (
        <details className={styles.centreBulkResult} data-testid="import-bulk-result" open>
          <summary aria-live="polite">{summarizeBulk(results, t)}</summary>
          <ul>
            {results.items.map((item) => (
              <li key={item.id}>
                {item.name} · {outcomeLabel(t, item.outcome, item.reason, labels.protected)}
                {item.detail ? ` — ${item.detail}` : ""}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {children}
      <ConfirmDialog open={open} title={label}
        description={archived ? labels.restoreBody : t("archiveImportBody")}
        cancelLabel={t("removeCancel")} confirmLabel={label} pending={pending}
        confirmDisabled={!documents.length}
        onCancel={() => setOpen(false)} onConfirm={apply}>
        <ul>{documents.map((doc) => <li key={doc.id}>{doc.name}</li>)}</ul>
      </ConfirmDialog>
      <ConfirmDialog open={hideOpen} title={t("removeFromHistoryTitle")} description={t("removeFromHistoryBody")}
        cancelLabel={t("removeCancel")} confirmLabel={t("removeFromHistory")} pending={pending}
        confirmDisabled={!documents.length}
        onCancel={() => setHideOpen(false)} onConfirm={hideFromHistory}>
        <ul>{documents.map((doc) => <li key={doc.id}>{doc.name}</li>)}</ul>
      </ConfirmDialog>
      <ConfirmDialog open={deletePreview !== null} title={t("deleteImportPermanentTitle")} description={labels.deleteBody}
        tone="danger" cancelLabel={t("removeCancel")} confirmLabel={t("deleteImportPermanentConfirm")} pending={pending}
        error={error ? t("errors.saveFailed") : null}
        confirmDisabled={!deletePreview?.some((doc) => doc.eligible)}
        onCancel={() => { setDeletePreview(null); setError(false); }} onConfirm={confirmDelete}>
        {deletePreview ? (
          <p>{t("workspaceDeleteEligibleCount", {
            eligible: deletePreview.filter((doc) => doc.eligible).length,
            total: deletePreview.length,
          })}</p>
        ) : null}
        <ul>{deletePreview?.map((doc) => (
          <li key={doc.id}>
            {doc.name} · {doc.eligible ? labels.eligible : shellProtectLabel(t, doc.reason, labels.protected)}
          </li>
        ))}</ul>
      </ConfirmDialog>
    </Selection.Provider>
  );
}
