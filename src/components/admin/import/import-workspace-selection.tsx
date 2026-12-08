"use client";

import { createContext, useContext, useState, useTransition, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { ConfirmDialog } from "@/components/admin/content/exam-paper-ui";
import { archiveImportBatchAction, cleanupImportShellsAction, restoreImportBatchAction } from "@/lib/import/import-batch-actions";
import common from "@/components/admin/content/admin-content.module.css";
import styles from "./import.module.css";

type Document = { id: string; name: string };
const Selection = createContext<{
  chosen: Set<string>;
  toggle: (id: string) => void;
  pending: boolean;
} | null>(null);

export function ImportWorkspaceCheckbox({ id, name }: { id: string; name: string }) {
  const selection = useContext(Selection);
  if (!selection) return null;
  return <input type="checkbox" aria-label={name} checked={selection.chosen.has(id)}
    onChange={() => selection.toggle(id)} disabled={selection.pending} />;
}

export function ImportWorkspaceSelection({
  groups, archived, canDelete, labels, children,
}: {
  groups: Array<{ id: string; documents: Document[] }>;
  archived: boolean;
  canDelete: boolean;
  labels: { selectAll: string; selected: string[]; updated: string; restoreBody: string;
    deleteBody: string; eligible: string; protected: string; clearPage: string };
  children: ReactNode;
}) {
  const t = useTranslations("admin.import");
  const router = useRouter();
  const [chosen, setChosen] = useState(new Set<string>());
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<Array<Document & { ok: boolean }>>([]);
  const [deletePreview, setDeletePreview] = useState<Array<Document & { eligible: boolean }> | null>(null);
  const [error, setError] = useState(false);
  const [pending, submit] = useTransition();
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
      setDeletePreview(targets.map((doc) => ({
        ...doc, eligible: result.outcomes.some((entry) => entry.id === doc.id && entry.outcome === "eligible"),
      })));
    });
  }

  function confirmDelete() {
    const eligible = (deletePreview ?? []).filter((doc) => doc.eligible);
    setError(false);
    submit(async () => {
      const result = await cleanupImportShellsAction(eligible.map((doc) => doc.id), true)
        .catch(() => ({ error: "saveFailed" as const }));
      if ("error" in result) {
        setError(true);
        return;
      }
      setResults(eligible.map((doc) => ({
        ...doc, ok: result.outcomes.some((entry) => entry.id === doc.id && entry.outcome === "deleted"),
      })));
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
      const outcomes = [];
      for (const doc of documents) {
        const result = await action(doc.id).catch(() => ({ error: "saveFailed" }));
        outcomes.push({ ...doc, ok: "ok" in result });
      }
      setResults(outcomes);
      setChosen(new Set());
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <Selection.Provider value={{ chosen, toggle, pending }}>
      {groups.length > 0 ? (
        <div className={styles.filters}>
          <label>
            <input type="checkbox" aria-label={labels.selectAll} checked={selected.length === groups.length} disabled={pending}
              onChange={(event) => setChosen(event.target.checked ? new Set(groups.map((group) => group.id)) : new Set())} />
            {labels.selectAll}
          </label>
          <span aria-live="polite">{labels.selected[selected.length]}</span>
          <button type="button" className={common.buttonSecondary} disabled={pending || !documents.length} onClick={() => setOpen(true)}>
            {label}
          </button>
          {archived && canDelete ? (
            <>
              <button type="button" className={common.buttonSecondary} disabled={pending || !documents.length} onClick={() => previewDelete(documents)}>{t("deleteImport")}</button>
              <button type="button" className={common.buttonSecondary} disabled={pending} onClick={() => previewDelete(groups.flatMap((group) => group.documents))}>{labels.clearPage}</button>
            </>
          ) : null}
        </div>
      ) : null}
      {error && !deletePreview ? <p role="alert">{t("errors.saveFailed")}</p> : null}
      {results.length ? (
        <ul aria-live="polite">
          {results.map((result) => <li key={result.id}>{result.name} · {result.ok ? labels.updated : t("errors.saveFailed")}</li>)}
        </ul>
      ) : null}
      {children}
      <ConfirmDialog open={open} title={label}
        description={archived ? labels.restoreBody : t("archiveImportBody")}
        cancelLabel={t("removeCancel")} confirmLabel={label} pending={pending}
        confirmDisabled={!documents.length}
        onCancel={() => setOpen(false)} onConfirm={apply}>
        <ul>{documents.map((doc) => <li key={doc.id}>{doc.name}</li>)}</ul>
      </ConfirmDialog>
      <ConfirmDialog open={deletePreview !== null} title={t("deleteImportTitle")} description={labels.deleteBody}
        tone="danger" cancelLabel={t("removeCancel")} confirmLabel={t("deleteConfirm")} pending={pending}
        error={error ? t("errors.saveFailed") : null}
        confirmDisabled={!deletePreview?.some((doc) => doc.eligible)}
        onCancel={() => { setDeletePreview(null); setError(false); }} onConfirm={confirmDelete}>
        <ul>{deletePreview?.map((doc) => <li key={doc.id}>{doc.name} · {doc.eligible ? labels.eligible : labels.protected}</li>)}</ul>
      </ConfirmDialog>
    </Selection.Provider>
  );
}
