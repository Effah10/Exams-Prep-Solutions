"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";

import type { ManageStatusState } from "@/lib/content/manage-rules";
import styles from "@/components/admin/content/admin-content.module.css";

type StatusAction = (state: ManageStatusState, formData: FormData) => Promise<ManageStatusState>;

export function StatusToggle({ action, id, active, name }: { action: StatusAction; id: string; active: boolean; name: string }) {
  const t = useTranslations("admin.manage");
  const [state, formAction, pending] = useActionState(action, {});

  return (
    <form action={formAction} className={styles.toggleWrap}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="active" value={active ? "false" : "true"} />
      <button
        type="submit"
        className={styles.buttonQuiet}
        disabled={pending}
        aria-label={t(active ? "common.deactivateNamed" : "common.activateNamed", { name })}
      >
        {pending ? t("common.updating") : active ? t("common.deactivate") : t("common.activate")}
      </button>
      {state.error ? (
        <span role="alert" className={styles.toggleError}>
          {t(`errors.${state.error}`)}
        </span>
      ) : null}
    </form>
  );
}
