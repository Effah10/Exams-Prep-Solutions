import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { theoryMarkingQuery, type TheoryMarkingFilters } from "@/lib/admin/theory-marking";
import { theoryAutoSetupQuery, type TheoryAutoSetupFilters } from "@/lib/admin/theory-auto-setup";
import { cn } from "@/utils/cn";
import styles from "@/components/admin/theory-marking/theory-marking.module.css";

export async function TheoryMarkingTabs({
  basePath,
  active,
  submissionFilters,
  setupFilters,
}: {
  basePath: string;
  active: "submissions" | "setup";
  submissionFilters: TheoryMarkingFilters;
  setupFilters: TheoryAutoSetupFilters;
}) {
  const t = await getTranslations("admin.theoryMarking.tabs");
  const submissionsHref = `${basePath}${theoryMarkingQuery({ ...submissionFilters, page: 1 }, 1)}`;
  const setupHref = `${basePath}${theoryAutoSetupQuery({ ...setupFilters, question: "", page: 1 }, 1)}`;
  return (
    <nav className={styles.tabs} aria-label={t("label")}>
      <Link
        href={submissionsHref || basePath}
        className={cn(styles.tab, active === "submissions" && styles.tabActive)}
        aria-current={active === "submissions" ? "page" : undefined}
        data-testid="theory-marking-tab-submissions"
      >
        {t("submissions")}
      </Link>
      <Link
        href={setupHref}
        className={cn(styles.tab, active === "setup" && styles.tabActive)}
        aria-current={active === "setup" ? "page" : undefined}
        data-testid="theory-marking-tab-setup"
      >
        {t("setup")}
      </Link>
    </nav>
  );
}
