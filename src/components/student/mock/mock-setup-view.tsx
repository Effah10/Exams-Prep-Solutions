"use client";
import { useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Select } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { startMockAction } from "@/lib/student/mock/actions";
import { mockAttemptHref } from "@/lib/student/mock/links";
import type { MockCatalogue, MockDifficulty, MockFeedbackMode } from "@/lib/student/mock/types";
import { studentRoutes } from "@/lib/constants/routes";
import styles from "./mock.module.css";

export function MockSetupView({ result }: { result: { status: "ok"; data: MockCatalogue } | { status: "unavailable" | "error" } }) {
  const t = useTranslations("student.mock"); const params = useSearchParams();
  if (result.status !== "ok") return <div className={styles.page}><header className={styles.head}><h1>{t("title")}</h1><p>{t("description")}</p></header><section className={styles.state} role={result.status === "error" ? "alert" : undefined}><h2>{t(result.status === "error" ? "errorTitle" : "unavailableTitle")}</h2><p>{t(result.status === "error" ? "errorBody" : "unavailableBody")}</p></section></div>;
  return <MockSetupForm catalogue={result.data} initialSubject={params.get("subject") ?? ""} />;
}

function MockSetupForm({ catalogue, initialSubject }: { catalogue: MockCatalogue; initialSubject: string }) {
  const t = useTranslations("student.mock"); const router = useRouter(); const first = catalogue.subjects.find((s) => s.slug === initialSubject) ?? catalogue.subjects.find((s) => s.pools.mixed > 0) ?? catalogue.subjects[0];
  const [subjectId, setSubjectId] = useState(first?.id ?? ""); const [difficulty, setDifficulty] = useState<MockDifficulty>("mixed"); const [count, setCount] = useState(10);
  const [feedback, setFeedback] = useState<MockFeedbackMode>("instant"); const [timing, setTiming] = useState<"untimed" | "timed">("untimed"); const [duration, setDuration] = useState(30);
  const [error, setError] = useState(""); const [pending, startTransition] = useTransition(); const subject = catalogue.subjects.find((s) => s.id === subjectId);
  const available = subject?.pools[difficulty] ?? 0; const countOptions = [5, 10, 20, 30, 50, 100].filter((n) => n <= Math.min(available, catalogue.maximumQuestionCount));
  const selectedCount = countOptions.includes(count) ? count : countOptions.at(-1) ?? 0;
  const setSubject = (id: string) => { setSubjectId(id); setDifficulty("mixed"); setCount(10); const next = catalogue.subjects.find((s) => s.id === id); window.history.pushState(null, "", next ? `${studentRoutes.mock}?subject=${encodeURIComponent(next.slug)}` : studentRoutes.mock); };
  const start = () => startTransition(async () => { setError(""); if (!subject || selectedCount < 1) { setError(t("errors.pool")); return; } const result = await startMockAction({ subjectId, questionCount: selectedCount, difficulty, feedbackMode: feedback, untimed: timing === "untimed", durationMinutes: timing === "timed" ? duration : null, clientRequestId: crypto.randomUUID() }); if (result.status === "ok") router.push(result.href); else if (result.status === "insufficient") setError(t("errors.insufficient", { count: result.availableCount })); else setError(t("errors.start")); });
  if (!catalogue.entitled) return <div className={styles.page}><header className={styles.head}><h1>{t("title")}</h1><p>{t("description")}</p></header><section className={styles.state}><h2>{t("accessTitle")}</h2><p>{t("accessBody")}</p><Button href={studentRoutes.plans}>{t("viewPlans")}</Button></section></div>;
  if (!first) return <div className={styles.page}><header className={styles.head}><h1>{t("title")}</h1><p>{t("description")}</p></header><section className={styles.state}><h2>{t("emptyTitle")}</h2><p>{t("emptyBody")}</p></section></div>;
  return <div className={styles.page}><header className={styles.head}><h1>{t("title")}</h1><p>{t("description")}</p></header>{subject?.resumeAttemptId?<section className={`${styles.panel} ${styles.resume}`}><div><h2>{t("resumeTitle")}</h2><p className={styles.help}>{t("resumeBody",{subject:subject.name})}</p></div><Button href={mockAttemptHref(subject.resumeAttemptId)}>{t("resume")}</Button></section>:null}<section className={styles.panel}><div className={styles.form}><div className={styles.grid}>
    <label className={styles.field}><span>{t("subject")}</span><Select value={subjectId} onChange={(e)=>setSubject(e.target.value)}>{catalogue.subjects.map((s)=><option key={s.id} value={s.id} disabled={s.pools.mixed===0}>{s.name}</option>)}</Select></label>
    <label className={styles.field}><span>{t("difficulty")}</span><Select value={difficulty} onChange={(e)=>{setDifficulty(e.target.value as MockDifficulty);setCount(10)}}>{(["mixed","easy","standard","challenging"] as const).map((key)=><option key={key} value={key} disabled={(subject?.pools[key]??0)===0}>{t(`difficultyOptions.${key}`)} ({subject?.pools[key]??0})</option>)}</Select></label>
    <label className={styles.field}><span>{t("questionCount")}</span><Select value={String(selectedCount)} onChange={(e)=>setCount(Number(e.target.value))}>{countOptions.length?countOptions.map((n)=><option key={n} value={n}>{t("questions",{count:n})}</option>):<option value="0">{t("noneAvailable")}</option>}</Select></label>
    <label className={styles.field}><span>{t("feedback")}</span><Select value={feedback} onChange={(e)=>setFeedback(e.target.value as MockFeedbackMode)}><option value="instant">{t("feedbackOptions.instant")}</option><option value="end">{t("feedbackOptions.end")}</option></Select><small>{t(feedback==="instant"?"instantHelp":"endHelp")}</small></label>
    <label className={styles.field}><span>{t("timing")}</span><Select value={timing} onChange={(e)=>setTiming(e.target.value as "untimed"|"timed")}><option value="untimed">{t("timingOptions.untimed")}</option><option value="timed">{t("timingOptions.timed")}</option></Select></label>
    {timing==="timed"?<label className={styles.field}><span>{t("duration")}</span><input className={styles.duration} type="number" min={catalogue.minimumDurationMinutes} max={catalogue.maximumDurationMinutes} value={duration} onChange={(e)=>setDuration(Number(e.target.value))}/><small>{t("durationHelp",{min:catalogue.minimumDurationMinutes,max:catalogue.maximumDurationMinutes})}</small></label>:null}
  </div>{subject?<><ul className={styles.availability}><li>{t("poolMixed",{count:subject.pools.mixed})}</li><li>{t("poolReviewed",{count:subject.pools.easy+subject.pools.standard+subject.pools.challenging})}</li></ul>{subject.pools.sourceYearCount===1?<p className={styles.help}>{t("oneYear")}</p>:subject.pools.sourceYearCount>1?<p className={styles.help}>{t("balancedYears",{count:subject.pools.sourceYearCount})}</p>:<p className={styles.help}>{t("noYear")}</p>}</>:null}{error?<p className={styles.error} role="alert">{error}</p>:null}<div className={styles.actions}><Button onClick={start} pending={pending} pendingLabel={t("starting")} disabled={selectedCount<1}>{t("start")}</Button></div></div></section></div>;
}
