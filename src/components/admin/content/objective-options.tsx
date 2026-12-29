"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { confirmObjectiveOptions } from "@/lib/content/exam-structure-actions";
import { Button } from "@/components/ui/button";
import common from "./admin-content.module.css";

export function ObjectiveOptions({ id, count, value }: {id:string;count:number;value:string}) {
  const t = useTranslations("admin.examPapers");
  const [pending,start] = useTransition();
  const [saved,setSaved] = useState<boolean | null>(null);
  return <details className={common.panel} open={!!value}>
    <summary>{t("optionGroups")}</summary>
    <form action={form => start(async () => setSaved(await confirmObjectiveOptions(form)))}>
      <input type="hidden" name="paperId" value={id}/>
      <input type="hidden" name="count" value={count}/>
      <label>{t("optionGuide")}
        <textarea name="ranges" className={common.input} rows={3} defaultValue={value} onChange={()=>setSaved(null)}/>
      </label>
      <Button disabled={pending} type="submit">{t("optionSave")}</Button>
      {saved !== null && <p role="status">{t(saved ? "optionSaved" : "optionError")}</p>}
    </form>
  </details>;
}
