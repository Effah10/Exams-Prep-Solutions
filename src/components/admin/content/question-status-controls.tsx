"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";

import type { QuestionStatusState } from "@/lib/content/question-rules";
import { cn } from "@/utils/cn";
import c from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/content/question-bank.module.css";

type StatusAction = (state: QuestionStatusState, formData: FormData) => Promise<QuestionStatusState>;
type Change = "unpublish" | "archive" | "restore";

const TARGET: Record<Change, "draft" | "archived"> = { unpublish: "draft", archive: "archived", restore: "draft" };

/** Unpublish, archive and restore, each confirmed inline. There is no permanent deletion. */
export function QuestionStatusControls({
  action,
  id,
  from,
  canUnpublish,
  canArchive,
  canRestore,
}: {
  action: StatusAction;
  id: string;
  from: string;
  canUnpublish: boolean;
  canArchive: boolean;
  canRestore: boolean;
}) {
  const t = useTranslations("admin.questionBank.status");
  const [state, formAction, pending] = useActionState(action, {});
  const [confirming, setConfirming] = useState<Change | null>(null);
  const changes = (["unpublish", "archive", "restore"] as Change[]).filter(
    (change) => (change === "unpublish" && canUnpublish) || (change === "archive" && canArchive) || (change === "restore" && canRestore),
  );
  if (!changes.length) return null;

  return (
    <div className={styles.statusControls}>
      {confirming ? (
        <form action={formAction} className={styles.confirmBox} aria-busy={pending}>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="status" value={TARGET[confirming]} />
          {from ? <input type="hidden" name="from" value={from} /> : null}
          <p role="status">{t(`${confirming}Confirm`)}</p>
          <div className={styles.statusControls}>
            <button type="submit" className={cn(c.buttonSecondary, confirming === "archive" && styles.dangerButton)} disabled={pending}>
              {pending ? t("working") : t(`${confirming}Action`)}
            </button>
            <button type="button" className={c.buttonQuiet} onClick={() => setConfirming(null)} disabled={pending}>
              {t("keep")}
            </button>
          </div>
        </form>
      ) : (
        changes.map((change) => (
          <button key={change} type="button" className={cn(c.buttonQuiet, change === "archive" && styles.dangerButton)} onClick={() => setConfirming(change)}>
            {t(change)}
          </button>
        ))
      )}
      {state.error ? (
        <p className={c.fieldError} role="alert">
          {t(`errors.${state.error}`)}
        </p>
      ) : null}
    </div>
  );
}
