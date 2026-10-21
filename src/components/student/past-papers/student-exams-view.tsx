"use client";
import Link from "next/link";
import {useSearchParams} from "next/navigation";
import {useTranslations} from "next-intl";
import {Select} from "@/components/ui/select";
import {Button} from "@/components/ui/button";
import {StartPaperButton} from "./start-paper-button";
import {pastPaperAttemptHref} from "@/lib/student/past-papers/links";
import type {StudentExamPaper} from "@/lib/student/past-papers/types";
import {studentRoutes} from "@/lib/constants/routes";
import styles from "@/components/student/past-papers/student-exams.module.css";

type Result={status:"ok";entitled:boolean;papers:StudentExamPaper[]}|{status:"unavailable"|"error"};
export function StudentExamsView({result,ranking=null}:{result:Result;ranking?:{participate:boolean;nickname:string|null}|null}){const t=useTranslations("student.exams");const params=useSearchParams();const subject=params.get("subject")??"";const year=params.get("year")??"";
 const update=(key:string,value:string)=>{const next=new URLSearchParams(params.toString());if(value)next.set(key,value);else next.delete(key);window.history.pushState(null,"",`${studentRoutes.exams}${next.size?`?${next}`:""}`)};
 if(result.status!=="ok")return <div className={styles.page}><header><h1>{t("title")}</h1><p>{t("description")}</p></header><section className={styles.state} role={result.status==="error"?"alert":undefined}><h2>{t(result.status==="error"?"errorTitle":"unavailableTitle")}</h2><p>{t(result.status==="error"?"errorBody":"unavailableBody")}</p></section></div>;
 const subjects=[...new Map(result.papers.map(p=>[p.subjectSlug,{value:p.subjectSlug,label:p.subjectName}])).values()].sort((a,b)=>a.label.localeCompare(b.label));const years=[...new Set(result.papers.map(p=>p.year).filter((x):x is number=>x!==null))].sort((a,b)=>b-a);const papers=result.papers.filter(p=>(!subject||p.subjectSlug===subject)&&(!year||String(p.year)===year));
 return <div className={styles.page}><header className={styles.head}><div><h1>{t("title")}</h1><p>{t("description")}</p></div></header><section className={styles.filters} aria-label={t("filters")}><label><span>{t("subject")}</span><Select value={subject} onChange={e=>update("subject",e.target.value)}><option value="">{t("allSubjects")}</option>{subjects.map(x=><option key={x.value} value={x.value}>{x.label}</option>)}</Select></label><label><span>{t("year")}</span><Select value={year} onChange={e=>update("year",e.target.value)}><option value="">{t("allYears")}</option>{years.map(x=><option key={x} value={String(x)}>{x}</option>)}</Select></label>{subject||year?<Button variant="ghost" onClick={()=>window.history.pushState(null,"",studentRoutes.exams)}>{t("clear")}</Button>:null}</section>
 {!result.entitled?<section className={styles.state}><h2>{t("accessTitle")}</h2><p>{t("accessBody")}</p><Button href={studentRoutes.plans}>{t("viewPlans")}</Button></section>:null}
 {papers.length===0?<section className={styles.state}><h2>{t("emptyTitle")}</h2><p>{t("emptyBody")}</p></section>:<ul className={styles.list}>{papers.map(p=>{const typeLabel=p.paperType==="theory"?t("types.theory"):p.paperType==="objective"?t("types.objective"):null;return <li key={p.id} className={styles.paper}><div><p className={styles.subject}>{p.subjectName}</p><h2>{p.title??t("fallbackTitle",{year:p.year??"—"})}</h2><p className={styles.meta}>{typeLabel?<span className={styles.typeBadge} data-type={p.paperType}>{typeLabel}</span>:null}{t("meta",{year:p.year??"—",count:p.questionCount,duration:p.durationMinutes??"—"})}</p></div><div className={styles.action}>{p.resumeAttemptId?<Button href={pastPaperAttemptHref(p.resumeAttemptId)}>{t("resume")}</Button>:result.entitled&&p.startable&&p.durationMinutes?<StartPaperButton paperId={p.id} label={t("start")} duration={p.durationMinutes} instructions={null} paperType={p.paperType??"objective"} ranking={ranking}/>:<span>{result.entitled?t("notReady"):t("accessRequired")}</span>}</div></li>})}</ul>}
 <p className={styles.mobileHint}>{t("mobileHint")} <Link href={studentRoutes.subjects}>{t("browseSubjects")}</Link></p></div>;
}
