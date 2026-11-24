"use client";

import { useTranslations } from "next-intl";
import { startTransition, useActionState, useState } from "react";

import { ConfirmDialog } from "@/components/admin/content/exam-paper-ui";
import type { QuestionStatusState } from "@/lib/content/question-rules";
import { cn } from "@/utils/cn";
import c from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/content/question-bank.module.css";

type StatusAction = (state: QuestionStatusState, formData: FormData) => Promise<QuestionStatusState>;
type Change = "unpublish" | "archive" | "restore";

const TARGET: Record<Change, "draft" | "archived"> = { unpublish: "draft", archive: "archived", restore: "draft" };

/** Unpublish, archive and restore — each confirmed in a centred dialog. There is no permanent deletion. */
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
      {changes.map((change) => (
        <button
          key={change}
          type="button"
          className={cn(c.buttonQuiet, change === "archive" && styles.dangerButton)}
          onClick={() => setConfirming(change)}
        >
          {t(change)}
        </button>
      ))}
      {state.error ? (
        <p className={c.fieldError} role="alert">
          {t(`errors.${state.error}`)}
        </p>
      ) : null}
      <ConfirmDialog
        open={confirming !== null}
        title={confirming ? t(`${confirming}Title`) : ""}
        description={confirming ? t(`${confirming}Confirm`) : undefined}
        cancelLabel={t("cancel")}
        confirmLabel={confirming ? t(`${confirming}Action`) : ""}
        pendingLabel={t("working")}
        tone={confirming === "archive" ? "danger" : "primary"}
        pending={pending}
        testId={confirming ? `question-${confirming}-dialog` : undefined}
        onCancel={() => {
          if (!pending) setConfirming(null);
        }}
        onConfirm={() => {
          if (!confirming) return;
          const change = confirming;
          startTransition(() => {
            const data = new FormData();
            data.set("id", id);
            data.set("status", TARGET[change]);
            if (from) data.set("from", from);
            formAction(data);
            setConfirming(null);
          });
        }}
      />
    </div>
  );
}
