"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { updatePromotionStatusAction } from "@/lib/admin/promotion-actions";
import { Dialog } from "@/components/ui/dialog";
import styles from "./operations.module.css";

const actions = { paused: "pause", expired: "expire", active: "activate" } as const;

export function PromotionControls({ id, code, status }: { id: string; code: string; status: string }) {
  const t = useTranslations("admin.promotions");
  const common = useTranslations("admin.rankings");
  const [copy, setCopy] = useState<"copied" | "copyFailed" | null>(null);
  const [next, setNext] = useState<keyof typeof actions | null>(null);
  return (
    <>
      <div className={styles.actions}>
        <button type="button" className={styles.button} onClick={async () => {
          try {
            await navigator.clipboard.writeText(code);
            setCopy("copied");
          } catch {
            setCopy("copyFailed");
          }
        }}>{t("copyCode")}</button>
        {Object.entries(actions).map(([value, label]) => value === status ? null : (
          <button key={value} type="button" className={styles.button}
            onClick={() => setNext(value as keyof typeof actions)}>{t(label)}</button>
        ))}
      </div>
      {copy ? <p role="status">{t(copy)}</p> : null}
      <Dialog open={next !== null} title={t("confirmTitle")} description={t("confirmBody", { code })} onClose={() => setNext(null)}>
        {next ? <form action={updatePromotionStatusAction} className={styles.actions}>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="status" value={next} />
          <button type="submit" className={styles.button + " " + styles.primary}>{t(actions[next])}</button>
          <button type="button" className={styles.button} onClick={() => setNext(null)}>{common("cancel")}</button>
        </form> : null}
      </Dialog>
    </>
  );
}
