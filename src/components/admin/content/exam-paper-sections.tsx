"use client";

import { AlertCircle, CheckCircle2, FileText, Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";

import common from "@/components/admin/content/admin-content.module.css";
import paper from "@/components/admin/content/exam-paper.module.css";
import styles from "@/components/admin/content/exam-paper-sections.module.css";
import { saveExamSectionsAction, type StructureActionError } from "@/lib/content/exam-structure-actions";
import { sectionTotals, type SectionRow } from "@/lib/content/exam-structure";
import { readPaperSectionsAction } from "@/lib/import/import-setup-actions";
import type { PaperDocument } from "@/lib/import/reconcile-supabase";
import { cn } from "@/utils/cn";

type Row = Omit<SectionRow, "from" | "to" | "pick" | "questionMarks"> & { id: number; from: string; to: string; choose: boolean; pick: string; marks: string };

const KNOWN_ERRORS = ["permission", "archived", "structureInvalid", "selectionInvalid", "conflict", "invalid"] as const satisfies readonly StructureActionError[];

function editable(row: SectionRow, id: number): Row {
  return {
    id, key: row.key, label: row.label, instructions: row.instructions, from: String(row.from), to: String(row.to),
    choose: row.pick !== null, pick: row.pick ? String(row.pick) : "", marks: row.questionMarks ? String(row.questionMarks) : "",
  };
}

function rowError(row: Row, others: Row[]) {
  const whole = (value: string) => /^\d{1,3}$/.test(value) && Number(value) >= 1 && Number(value) <= 500;
  if (!row.label.trim()) return "label" as const;
  if (!whole(row.from) || !whole(row.to) || Number(row.to) < Number(row.from)) return "range" as const;
  if (others.some((other) => Number(row.from) <= Number(other.to) && Number(other.from) <= Number(row.to))) return "overlap" as const;
  if (row.choose && (!whole(row.pick) || Number(row.pick) > Number(row.to) - Number(row.from) + 1)) return "pick" as const;
  if (row.marks && !(/^\d{1,3}(\.\d{1,2})?$/.test(row.marks) && Number(row.marks) > 0)) return "marks" as const;
  return null;
}

export function ExamPaperSections({ paperId, updatedAt, theory, readOnly, instructions, rows: initial, numbers, confirmed, documents }: {
  paperId: string;
  updatedAt: string;
  theory: boolean;
  readOnly: boolean;
  instructions: string;
  rows: SectionRow[];
  numbers: number[];
  confirmed: boolean;
  documents: PaperDocument[];
}) {
  const t = useTranslations("admin.paperSections");
  const router = useRouter();
  const base = useId();
  const [text, setText] = useState(instructions);
  const [rows, setRows] = useState<Row[]>(() => initial.map(editable));
  const [nextId, setNextId] = useState(initial.length);
  const [tried, setTried] = useState(false);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [pending, start] = useTransition();
  const disabled = readOnly || pending;

  const edit = (id: number, change: Partial<Row>) => setRows((current) => current.map((row) => (row.id === id ? { ...row, ...change } : row)));
  const errors = new Map(rows.map((row) => [row.id, rowError(row, rows.filter((other) => other.id !== row.id))]));
  const valid = [...errors.values()].every((error) => !error);
  const parsed: SectionRow[] = rows.map((row) => ({
    key: row.key, label: row.label, instructions: row.instructions, from: Number(row.from), to: Number(row.to),
    pick: row.choose ? Number(row.pick) : null, questionMarks: row.marks ? Number(row.marks) : null,
  }));
  const totals = valid ? sectionTotals(parsed, numbers) : null;

  const add = () => {
    const last = Math.max(0, ...rows.map((row) => Number(row.to) || 0));
    const end = Math.max(last + 1, ...numbers);
    setRows([...rows, { id: nextId, key: "", label: t("defaultLabel", { letter: String.fromCharCode(65 + Math.min(rows.length, 25)) }), instructions: "", from: String(last + 1), to: String(end), choose: false, pick: "", marks: "" }]);
    setNextId(nextId + 1);
  };

  const read = (batchId: string) => {
    setMessage(null);
    start(async () => {
      const found = await readPaperSectionsAction(batchId).catch(() => ({ ok: false as const }));
      if (!found.ok || (!found.instructions && !found.rows.length)) {
        setMessage({ tone: "error", text: t("readNothing") });
        return;
      }
      if (found.instructions) setText(found.instructions);
      if (found.rows.length) {
        setRows(found.rows.map((row, index) => editable({ ...row, key: rows.find((current) => current.label === row.label)?.key ?? "", questionMarks: Number(rows.find((current) => current.label === row.label)?.marks) || null }, nextId + index)));
        setNextId(nextId + found.rows.length);
      }
      setMessage({ tone: "success", text: t(found.confident ? "readDone" : "readCheck") });
    });
  };

  const save = (event: React.FormEvent) => {
    event.preventDefault();
    setTried(true);
    setMessage(null);
    if (!valid) {
      setMessage({ tone: "error", text: t("fix") });
      return;
    }
    start(async () => {
      const result = await saveExamSectionsAction({ paperId, updatedAt, instructions: text, rows: parsed }).catch(() => ({ ok: false as const, error: "saveFailed" as const }));
      if (!result.ok) {
        const known = KNOWN_ERRORS.find((code) => code === result.error);
        setMessage({ tone: "error", text: t(`errors.${known ?? "saveFailed"}`) });
        return;
      }
      setMessage({ tone: "success", text: t(theory && rows.length && !result.ruleApplied ? "savedWaiting" : "saved") });
      router.refresh();
    });
  };

  return (
    <form onSubmit={save} className={styles.form} noValidate aria-busy={pending || undefined} data-testid="exam-sections-form">
      {!readOnly && documents.length ? (
        <div className={styles.documents}>
          {documents.slice(0, 3).map((document) => (
            <button key={document.id} type="button" className={cn(paper.btn, paper.btnSecondary)} disabled={pending} onClick={() => read(document.id)}>
              <FileText aria-hidden="true" size={16} /> {t("read", { filename: document.filename })}
            </button>
          ))}
        </div>
      ) : null}
      <div>
        <label htmlFor={`${base}-text`} className={common.label}>{t("instructions")}</label>
        <textarea id={`${base}-text`} className={common.textarea} rows={4} maxLength={4000} value={text} disabled={disabled} aria-describedby={`${base}-text-hint`} onChange={(event) => setText(event.target.value)} />
        <p id={`${base}-text-hint`} className={paper.hint}>{t("instructionsHint")}</p>
      </div>
      {rows.map((row, index) => {
        const error = tried || (row.from && row.to && errors.get(row.id) !== "label") ? errors.get(row.id) : null;
        const id = `${base}-${row.id}`;
        const invalid = (...codes: string[]) => (error && codes.includes(error) ? true : undefined);
        return (
          <fieldset key={row.id} className={styles.row} disabled={disabled} aria-describedby={error ? `${id}-error` : undefined}>
            <legend className={paper.srOnly}>{t("sectionNumber", { number: index + 1 })}</legend>
            <label className={styles.name}>
              <span className={common.label}>{t("name")}</span>
              <input className={common.input} value={row.label} maxLength={80} aria-invalid={invalid("label")} onChange={(event) => edit(row.id, { label: event.target.value })} />
            </label>
            <label>
              <span className={common.label}>{t("from")}</span>
              <input className={common.input} inputMode="numeric" value={row.from} aria-invalid={invalid("range", "overlap")} onChange={(event) => edit(row.id, { from: event.target.value.trim() })} />
            </label>
            <label>
              <span className={common.label}>{t("to")}</span>
              <input className={common.input} inputMode="numeric" value={row.to} aria-invalid={invalid("range", "overlap")} onChange={(event) => edit(row.id, { to: event.target.value.trim() })} />
            </label>
            {theory ? (
              <>
                <label className={styles.wide}>
                  <span className={common.label}>{t("rule")}</span>
                  <select className={common.select} value={row.choose ? "choose" : "all"} onChange={(event) => edit(row.id, { choose: event.target.value === "choose", pick: row.pick || "1" })}>
                    <option value="all">{t("ruleAll")}</option>
                    <option value="choose">{t("ruleChoose")}</option>
                  </select>
                </label>
                {row.choose ? (
                  <label>
                    <span className={common.label}>{t("pick")}</span>
                    <input className={common.input} inputMode="numeric" value={row.pick} aria-invalid={invalid("pick")} onChange={(event) => edit(row.id, { pick: event.target.value.trim() })} />
                  </label>
                ) : null}
                <label>
                  <span className={common.label}>{t("marks")}</span>
                  <input className={common.input} inputMode="decimal" value={row.marks} placeholder={t("optional")} aria-invalid={invalid("marks")} onChange={(event) => edit(row.id, { marks: event.target.value.trim() })} />
                </label>
              </>
            ) : null}
            {!readOnly ? (
              <button type="button" className={cn(paper.iconButton, styles.remove)} aria-label={t("remove", { name: row.label || index + 1 })} title={t("remove", { name: row.label || index + 1 })} onClick={() => setRows(rows.filter((other) => other.id !== row.id))}>
                <X aria-hidden="true" size={16} />
              </button>
            ) : null}
            <label className={styles.full}>
              <span className={common.label}>{t("sectionInstructions")}</span>
              <textarea className={common.textarea} rows={2} maxLength={4000} value={row.instructions} placeholder={t("optional")} onChange={(event) => edit(row.id, { instructions: event.target.value })} />
            </label>
            {error ? <p id={`${id}-error`} className={cn(common.fieldError, styles.full)}>{t(`rowErrors.${error}`)}</p> : null}
          </fieldset>
        );
      })}
      {rows.length === 0 ? <p className={paper.hint}>{t("none")}</p> : null}
      {theory && totals && rows.length ? (
        <p className={paper.rulePreview} data-testid="sections-preview">
          {t("preview", { answer: totals.answer, total: totals.total })}{" "}
          {rows.map((row) => t(row.choose ? "previewChoose" : "previewAll", { name: row.label, pick: Number(row.pick), total: Number(row.to) - Number(row.from) + 1 })).join(" · ")}
        </p>
      ) : null}
      {totals?.outside.length && rows.length ? <p className={paper.hint} data-testid="sections-outside">{t(theory ? "outside" : "outsideObjective", { numbers: totals.outside.slice(0, 12).join(", ") })}</p> : null}
      {theory && !confirmed ? <p className={paper.hint}>{t("unconfirmed")}</p> : null}
      {message ? (
        <p className={cn(common.banner, message.tone === "error" ? common.bannerError : common.bannerSuccess)} role={message.tone === "error" ? "alert" : "status"}>
          {message.tone === "error" ? <AlertCircle aria-hidden="true" size={16} /> : <CheckCircle2 aria-hidden="true" size={16} />} {message.text}
        </p>
      ) : null}
      {!readOnly ? (
        <div className={paper.formFoot}>
          <button type="button" className={cn(paper.btn, paper.btnSecondary)} disabled={pending || rows.length >= 20} onClick={add}><Plus aria-hidden="true" size={16} /> {t("add")}</button>
          <button type="submit" className={cn(paper.btn, paper.btnPrimary)} disabled={pending} data-testid="exam-sections-save">{pending ? t("saving") : t("save")}</button>
        </div>
      ) : null}
    </form>
  );
}
