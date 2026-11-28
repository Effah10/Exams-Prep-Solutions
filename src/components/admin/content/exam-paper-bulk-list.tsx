"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { ConfirmDialog } from "./exam-paper-ui";
import { ExamPaperListActions } from "./exam-paper-list-actions";
import { Button } from "@/components/ui/button";
import { bulkSetExamPaperStatusAction } from "@/lib/content/exam-paper-actions";
import type { QuestionState } from "@/lib/content/question-rules";
import styles from "./exam-paper.module.css";

export type BulkPaperRow = { id:string; name:string; status:QuestionState; href:string; meta:string; canDelete:boolean; filterQuery:string };

export function ExamPaperBulkList({ rows, canChangeStatus }: { rows:BulkPaperRow[]; canChangeStatus:boolean }) {
  const t=useTranslations("admin.examPapers"), pathname=usePathname(), search=useSearchParams().toString();
  const [selected,setSelected]=useState<Set<string>>(new Set()), [confirming,setConfirming]=useState(false), [result,setResult]=useState<Awaited<ReturnType<typeof bulkSetExamPaperStatusAction>>|null>(null), [pending,startTransition]=useTransition();
  const archived=rows.every((row)=>row.status==="archived");
  const selectable=useMemo(()=>rows.filter((row)=>archived||row.status!=="published"),[rows,archived]);
  useEffect(()=>{setSelected(new Set());setResult(null)},[pathname,search]);
  const chosen=rows.filter((row)=>selected.has(row.id));
  const toggle=(id:string)=>setSelected((old)=>{const next=new Set(old);next.has(id)?next.delete(id):next.add(id);return next});
  const summary=chosen.map((row)=>`${row.name} — ${t(`statuses.${row.status}`)}`).join("\n");
  return <>
    {canChangeStatus?<div className={styles.bulkBar}>
      <label className={styles.bulkCheck}><input type="checkbox" checked={selectable.length>0&&selectable.every((row)=>selected.has(row.id))} onChange={(e)=>setSelected(e.target.checked?new Set(selectable.map((row)=>row.id)):new Set())}/> {t("selectAllPage")}</label>
      <span aria-live="polite">{t("selectedCount",{count:selected.size})}</span>
      <button type="button" className={styles.bulkLink} disabled={!selected.size} onClick={()=>setSelected(new Set())}>{t("clearSelection")}</button>
      <button type="button" className={styles.bulkButton} disabled={!selected.size} onClick={()=>{setResult(null);setConfirming(true)}}>{t(archived?"restoreSelected":"archiveSelected")}</button>
    </div>:null}
    {result?.ok?<div className={styles.bulkResults} role="status"><p>{t("bulkResult",{ok:result.results.filter(r=>r.outcome==="ok").length,skipped:result.results.filter(r=>r.outcome==="skipped").length,failed:result.results.filter(r=>r.outcome==="failed").length})}</p>{result.results.filter(r=>r.outcome==="failed").map(r=><p key={r.id}>{r.title}: {r.error}</p>)}</div>:null}
    <div className={styles.list}>{rows.map((row)=><article key={row.id} className={styles.paper} data-testid="exam-paper-list-row">
      {canChangeStatus?<label className={styles.paperCheckbox}><input type="checkbox" aria-label={t("selectPaper",{title:row.name})} checked={selected.has(row.id)} disabled={!archived&&row.status==="published"} onChange={()=>toggle(row.id)}/></label>:null}
      <div className={styles.paperMain}><Link className={styles.paperTitle} href={row.href}>{row.name}</Link><p className={styles.meta}>{row.meta}</p></div><span className={styles.chip}>{t(`statuses.${row.status}`)}</span>
      <div className={styles.paperActions}><Button href={row.href} variant="secondary">{t("view")}</Button><ExamPaperListActions paperId={row.id} status={row.status} href={row.href} canEdit={canChangeStatus} canDelete={row.canDelete} filterQuery={row.filterQuery}/></div>
    </article>)}</div>
    <ConfirmDialog open={confirming} title={t(archived?"bulkRestoreTitle":"bulkArchiveTitle")} description={`${t(archived?"bulkRestoreBody":"bulkArchiveBody")}\n\n${summary}`} cancelLabel={t("cancel")} confirmLabel={t(archived?"bulkRestoreConfirm":"bulkArchiveConfirm")} pendingLabel={t("saving")} pending={pending} error={result&&!result.ok?t(`statusErrors.${result.error}`):null} onCancel={()=>setConfirming(false)} onConfirm={()=>startTransition(async()=>{const value=await bulkSetExamPaperStatusAction({paperIds:chosen.map(r=>r.id),status:archived?"draft":"archived",titles:Object.fromEntries(chosen.map(r=>[r.id,r.name])),fromStatuses:Object.fromEntries(chosen.map(r=>[r.id,r.status]))});setResult(value);if(value.ok){setSelected(new Set());setConfirming(false)}})}/>
  </>;
}
