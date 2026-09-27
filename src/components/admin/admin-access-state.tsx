import { getTranslations } from "next-intl/server";

import styles from "@/components/admin/admin-shell.module.css";

export async function AdminAccessState({ state }: { state: "unconfigured" | "suspended" | "unavailable" | "forbidden" }) {
  const t = await getTranslations("admin.accessState");

  return (
    <section className={styles.stateCard} aria-labelledby="admin-access-state-title">
      <h1 id="admin-access-state-title" className={styles.stateTitle}>
        {t(`${state}.title`)}
      </h1>
      <p className={styles.stateBody}>{t(`${state}.body`)}</p>
    </section>
  );
}
