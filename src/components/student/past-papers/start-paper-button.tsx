"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { startPastPaperAction } from "@/lib/student/past-papers/actions";
import styles from "@/components/student/student-subjects.module.css";
import { Dialog } from "@/components/ui/dialog";
import { useTranslations } from "next-intl";

export function StartPaperButton({paperId,label,duration,instructions}:{paperId:string;label:string;duration:number;instructions:string|null}) {
  const t=useTranslations("student.pastPapers"); const router=useRouter(); const [pending,start]=useTransition(); const [error,setError]=useState(false); const [open,setOpen]=useState(false);
  const begin=()=>start(async()=>{setError(false);const result=await startPastPaperAction({paperId,clientRequestId:crypto.randomUUID()});if(result.status==="ok")router.push(result.href);else{setOpen(false);setError(true);}});
  return <div><button className={styles.topicPractice} type="button" disabled={pending} onClick={()=>setOpen(true)}>{label}</button>{error?<p className={styles.practiceNote} role="alert">{t("errors.start")}</p>:null}<Dialog open={open} onClose={()=>setOpen(false)} title={t("startTitle")} description={t("startDescription",{duration})}><div className={styles.practiceBody}>{instructions?<p className={styles.practiceNote}>{instructions}</p>:null}<p className={styles.practiceNote}>{t("timerWarning")}</p><div className={styles.practiceActions}><button className={styles.practicePrimary} type="button" disabled={pending} onClick={begin}>{pending?t("starting"):t("begin")}</button><button className={styles.practiceSecondary} type="button" disabled={pending} onClick={()=>setOpen(false)}>{t("cancel")}</button></div></div></Dialog></div>;
}
