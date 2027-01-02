"use client";

import { AlertCircle, CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";

import { AdminDialog } from "@/components/admin/content/exam-paper-ui";
import common from "@/components/admin/content/admin-content.module.css";
import paper from "@/components/admin/content/exam-paper.module.css";
import styles from "@/components/admin/content/import-problems.module.css";
import { adminRoutes } from "@/lib/constants/routes";
import {
  acceptSafeMatchesAction,
  decideImportItemAction,
  discardImportAction,
  reopenImportItemAction,
  separateImportComponentAction,
  type ReconcileError,
  type ReconcileResult,
} from "@/lib/import/reconcile-actions";
import type { Reconciliation, ReconcileRow, ReconcileSide } from "@/lib/import/reconcile-supabase";
import { cn } from "@/utils/cn";

const GROUPS = ["safe", "review", "different", "missing", "saved", "excluded"] as const;
type Group = (typeof GROUPS)[number];

function groupOf(row: ReconcileRow): Group {
  if (row.reason === "not_attached") return "saved";
  if (row.reason === "exclusion_reason") return "excluded";
  if (row.verdict === "identical" || row.verdict === "wording") return "safe";
  return row.verdict;
}

/** Marks the words that the other version does not have, so a small change is easy to see. */
function Compared({ value, other }: { value: string; other: string }) {
  const words = new Map<string, number>();
  for (const word of other.split(/\s+/)) words.set(word, (words.get(word) ?? 0) + 1);
  return (
    <>
      {value.split(/(\s+)/).map((word, index) => {
        if (!word.trim()) return word;
        const left = words.get(word) ?? 0;
        if (left > 0) {
          words.set(word, left - 1);
          return word;
        }
        return <mark key={index}>{word}</mark>;
      })}
    </>
  );
}

function Side({ title, side, other }: { title: string; side: ReconcileSide; other: ReconcileSide | null }) {
  const t = useTranslations("admin.importProblems");
  return (
    <div className={styles.side}>
      <h4>{title}</h4>
      <p>{other ? <Compared value={side.text} other={other.text} /> : side.text}</p>
      {side.options.length ? (
        <ol>
          {side.options.map((option) => (
            <li key={option.label}>
              <b>{option.label}.</b>{" "}
              {other ? <Compared value={option.text} other={other.options.find((item) => item.label === option.label)?.text ?? ""} /> : option.text}
              {side.correct === option.label ? <span className={styles.answer}>{t("answer")}</span> : null}
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

export function ImportProblemsPanel({ paperId, data, open, readOnly, canPublish }: {
  paperId: string;
  data: Reconciliation;
  open: boolean;
  readOnly: boolean;
  canPublish: boolean;
}) {
  const t = useTranslations("admin.importProblems");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string; href?: string } | null>(null);
  const [reasonFor, setReasonFor] = useState<{ kind: "item"; row: ReconcileRow } | { kind: "batch"; id: string } | null>(null);
  const [reason, setReason] = useState("");
  const [targets, setTargets] = useState<Record<string, string>>({});
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const reasonId = useId();

  const run = <T,>(action: () => Promise<ReconcileResult<T>>, done: (result: { ok: true } & T) => { text: string; href?: string }) => {
    setMessage(null);
    start(async () => {
      const result = await action().catch(() => ({ ok: false as const, error: "saveFailed" as ReconcileError }));
      if (!result.ok) setMessage({ tone: "error", text: t(`errors.${result.error}`) });
      else setMessage({ tone: "success", ...done(result) });
      setReasonFor(null);
      setReason("");
      router.refresh();
    });
  };
  const decide = (row: ReconcileRow, decision: Parameters<typeof decideImportItemAction>[0]["decision"]) =>
    run(() => decideImportItemAction({ paperId, itemId: row.itemId, updatedAt: row.updatedAt, decision }), () => ({ text: t("saved", { number: row.number }) }));

  const own = data.rows.filter((row) => row.reason !== "wrong_component");
  const grouped = GROUPS.map((key) => ({ key, rows: own.filter((row) => groupOf(row) === key) })).filter((group) => group.rows.length);
  const wrong = data.batches.filter((batch) => batch.wrongComponent > 0);
  const safe = grouped.find((group) => group.key === "safe")?.rows.length ?? 0;
  const itemHref = (row: ReconcileRow) => `${adminRoutes.questionImport}/${row.batchId}?item=${row.itemId}`;

  if (!data.rows.length && !data.decisions.length && !message) return null;

  return (
    <section id="import-problems" className={paper.panel} data-testid="import-problems" aria-labelledby="import-problems-title" aria-busy={pending || undefined}>
      <h2 id="import-problems-title">{data.rows.length ? t("title", { count: data.rows.length }) : t("titleDone")}</h2>
      {data.rows.length ? (
        <>
          <p className={paper.hint}>{t("lede")}</p>
          <ul className={styles.summary}>
            {grouped.map((group) => <li key={group.key}><strong>{group.rows.length}</strong> {t(`groups.${group.key}.short`)}</li>)}
            {wrong.length ? <li><strong>{wrong.reduce((sum, batch) => sum + batch.wrongComponent, 0)}</strong> {t("wrongComponentShort")}</li> : null}
          </ul>
        </>
      ) : null}
      {message ? (
        <p className={cn(common.banner, message.tone === "error" ? common.bannerError : common.bannerSuccess)} role={message.tone === "error" ? "alert" : "status"}>
          {message.tone === "error" ? <AlertCircle aria-hidden="true" size={16} /> : <CheckCircle2 aria-hidden="true" size={16} />}
          <span>{message.text} {message.href ? <Link href={message.href}>{t("openPaper")}</Link> : null}</span>
        </p>
      ) : null}

      {safe && !readOnly ? (
        <div className={styles.primary}>
          <button type="button" className={cn(paper.btn, paper.btnPrimary)} disabled={pending} data-testid="accept-safe-matches"
            onClick={() => run(() => acceptSafeMatchesAction(paperId), (result) => ({ text: t("safeDone", { count: result.count }) }))}>
            {t("acceptSafe", { count: safe })}
          </button>
          <p className={paper.hint}>{t("acceptSafeHint")}</p>
        </div>
      ) : null}

      {wrong.map((batch) => {
        const kind = data.rows.find((row) => row.batchId === batch.id && row.reason === "wrong_component")!.kind;
        return (
          <div key={batch.id} className={styles.notice} data-testid="wrong-component">
            <p><strong>{t(`wrongComponent.${kind}`, { count: batch.wrongComponent })}</strong></p>
            <p className={paper.hint}>{t("wrongComponentHint", { filename: batch.filename })}</p>
            {readOnly ? null : (
              <div className={styles.actions}>
                {data.targets.length ? (
                  <label className={styles.inlineField}>
                    <span>{t("moveTo")}</span>
                    <select className={common.select} value={targets[batch.id] ?? data.targets[0].id} disabled={pending} onChange={(event) => setTargets({ ...targets, [batch.id]: event.target.value })}>
                      {data.targets.map((target) => <option key={target.id} value={target.id}>{target.label}</option>)}
                      <option value="new">{t("newDraft")}</option>
                    </select>
                  </label>
                ) : null}
                <button type="button" className={cn(paper.btn, paper.btnSecondary)} disabled={pending} data-testid="separate-component" onClick={() => {
                  const target = targets[batch.id] ?? data.targets[0]?.id ?? "new";
                  run(() => separateImportComponentAction(paperId, batch.id, target === "new" ? null : target),
                    (result) => ({ text: t("separated", { count: result.questions }), href: `${adminRoutes.examPapers}/${result.paperId}` }));
                }}>
                  {t(`move.${kind}`)}
                </button>
              </div>
            )}
          </div>
        );
      })}

      {grouped.map((group) => (
        <details key={group.key} className={styles.group} open={open && group.key !== "safe"} data-testid={`import-group-${group.key}`}>
          <summary>{t(`groups.${group.key}.title`, { count: group.rows.length })}</summary>
          <p className={paper.hint}>{t(`groups.${group.key}.hint`)}</p>
          <ul className={styles.rows}>
            {group.rows.map((row) => (
              <li key={row.itemId} id={`import-item-${row.itemId}`}>
                <details>
                  <summary>
                    <strong>{t("question", { number: row.number })}</strong>
                    <span className={styles.preview}>{row.imported.text.slice(0, 110)}</span>
                    {row.differences.map((difference) => <span key={difference} className={styles.tag}>{t(`differences.${difference}`)}</span>)}
                  </summary>
                  <div className={styles.compare}>
                    {row.match ? <Side title={t("onPaper", { number: row.match.number ?? "?" })} side={row.match.content} other={row.imported} /> : null}
                    <Side title={t("imported")} side={row.imported} other={row.match?.content ?? null} />
                  </div>
                  <p className={paper.hint}>{t("from", { filename: data.batches.find((batch) => batch.id === row.batchId)?.filename ?? "" })}</p>
                </details>
                <div className={styles.actions}>
                  {!readOnly && row.match && row.reason === "pending" ? (
                    <button type="button" className={cn(paper.btn, paper.btnSecondary)} disabled={pending} onClick={() => decide(row, { kind: "keep", questionId: row.match!.questionId })}>{t("keep")}</button>
                  ) : null}
                  {!readOnly && row.match && row.reason === "pending" && row.verdict !== "identical" && row.kind === "objective" && !row.differences.includes("answer") && (canPublish || !row.match.published) ? (
                    <button type="button" className={cn(paper.btn, paper.btnSecondary)} disabled={pending}
                      onClick={() => decide(row, { kind: "wording", questionId: row.match!.questionId, questionUpdatedAt: row.match!.updatedAt })}>{t("useImported")}</button>
                  ) : null}
                  {!readOnly && !row.match && row.reason === "pending" && data.choices.length ? (
                    <label className={styles.inlineField}>
                      <span>{t("sameAs")}</span>
                      <select className={common.select} value={chosen[row.itemId] ?? ""} disabled={pending} onChange={(event) => setChosen({ ...chosen, [row.itemId]: event.target.value })}>
                        <option value="">{t("choose")}</option>
                        {data.choices.map((choice) => <option key={choice.questionId} value={choice.questionId}>{t("choice", { number: choice.number ?? "?", text: choice.text })}</option>)}
                      </select>
                      {chosen[row.itemId] ? <button type="button" className={cn(paper.btn, paper.btnSecondary)} disabled={pending} onClick={() => decide(row, { kind: "keep", questionId: chosen[row.itemId] })}>{t("keep")}</button> : null}
                    </label>
                  ) : null}
                  <Link className={cn(paper.btn, paper.btnSecondary)} href={itemHref(row)}>{t(row.match ? "openImport" : "addFromImport")}</Link>
                  {!readOnly ? <button type="button" className={paper.linkButton} disabled={pending} onClick={() => { setReason(""); setReasonFor({ kind: "item", row }); }}>{t("notNeeded")}</button> : null}
                </div>
              </li>
            ))}
          </ul>
        </details>
      ))}

      {data.batches.length ? (
        <details className={styles.group}>
          <summary>{t("imports", { count: data.batches.length })}</summary>
          <ul className={styles.rows}>
            {data.batches.map((batch) => (
              <li key={batch.id}>
                <p><strong>{batch.filename}</strong> <span className={styles.preview}>{t("importMeta", { items: batch.items, open: batch.open })}</span></p>
                <div className={styles.actions}>
                  <Link className={cn(paper.btn, paper.btnSecondary)} href={`${adminRoutes.questionImport}/${batch.id}`}>{t("resume")}</Link>
                  {!readOnly ? <button type="button" className={paper.linkButton} disabled={pending} onClick={() => { setReason(""); setReasonFor({ kind: "batch", id: batch.id }); }}>{t("discard")}</button> : null}
                </div>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {data.decisions.length ? (
        <details className={styles.group} data-testid="import-decisions">
          <summary>{t("decisions", { count: data.decisions.length })}</summary>
          <ul className={styles.rows}>
            {data.decisions.map((row) => (
              <li key={row.itemId}>
                <p><strong>{t("question", { number: row.number ?? "?" })}</strong> {row.wordingApplied ? t("decided.wording") : t(`decided.${row.decision}`)}{row.reason ? ` · ${row.reason}` : ""}</p>
                {!readOnly ? <button type="button" className={paper.linkButton} disabled={pending} onClick={() => run(() => reopenImportItemAction(paperId, row.itemId), () => ({ text: t("undone") }))}>{t("undo")}</button> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <AdminDialog
        open={reasonFor !== null}
        title={t(reasonFor?.kind === "batch" ? "discardTitle" : "notNeededTitle")}
        description={t(reasonFor?.kind === "batch" ? "discardBody" : "notNeededBody")}
        onClose={() => { if (!pending) setReasonFor(null); }}
      >
        <form className={paper.dialogStack} onSubmit={(event) => {
          event.preventDefault();
          if (!reasonFor) return;
          if (reasonFor.kind === "item") return decide(reasonFor.row, { kind: "notNeeded", reason });
          const batch = data.batches.find((item) => item.id === reasonFor.id)!;
          run(() => discardImportAction(paperId, batch.id, batch.status, reason), () => ({ text: t("discarded", { filename: batch.filename }) }));
        }}>
          <label htmlFor={reasonId} className={common.label}>{t("reason")}</label>
          <input id={reasonId} className={common.input} value={reason} maxLength={500} required minLength={3} autoFocus onChange={(event) => setReason(event.target.value)} />
          <div className={paper.dialogFoot}>
            <button type="button" className={cn(paper.btn, paper.btnSecondary)} disabled={pending} onClick={() => setReasonFor(null)}>{t("cancel")}</button>
            <button type="submit" className={cn(paper.btn, paper.btnPrimary)} disabled={pending || reason.trim().length < 3}>{t(reasonFor?.kind === "batch" ? "discard" : "notNeeded")}</button>
          </div>
        </form>
      </AdminDialog>
    </section>
  );
}
