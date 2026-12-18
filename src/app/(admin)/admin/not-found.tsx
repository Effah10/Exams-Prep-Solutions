import { LayoutDashboard } from "@/components/ui/server-icons";
import { getTranslations } from "next-intl/server";

import { adminRoutes } from "@/lib/constants/routes";
import { Button } from "@/components/ui/button";
import styles from "@/components/admin/admin-shell.module.css";

/** Rendered inside the admin layout, which only shows children to active admins. */
export default async function AdminNotFound() {
  const t = await getTranslations("admin.notFound");

  return (
    <section className={styles.stateCard} aria-labelledby="admin-not-found-title">
      <p className={styles.stateEyebrow}>404</p>
      <h1 id="admin-not-found-title" className={styles.stateTitle}>
        {t("title")}
      </h1>
      <p className={styles.stateBody}>{t("body")}</p>
      <div>
        <Button href={adminRoutes.dashboard}>
          <LayoutDashboard aria-hidden="true" size={16} />
          {t("returnDashboard")}
        </Button>
      </div>
    </section>
  );
}
