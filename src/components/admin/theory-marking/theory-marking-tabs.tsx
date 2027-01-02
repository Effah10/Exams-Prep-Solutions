import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { submissionQuery, type SubmissionFilters } from "@/lib/admin/theory-submissions";
import { cn } from "@/utils/cn";
import styles from "@/components/admin/theory-marking/theory-marking.module.css";

export async function TheoryMarkingTabs({ basePath, filters }: { basePath: string; filters: SubmissionFilters }) {
  const t = await getTranslations("admin.theoryMarking.tabs");
  return (
    <nav className={styles.tabs} aria-label={t("label")}>
      {(["submissions", "marks"] as const).map((tab) => (
        <Link
          key={tab}
          href={`${basePath}${submissionQuery({ tab, subject: filters.subject, paper: filters.paper })}`}
          className={cn(styles.tab, filters.tab === tab && styles.tabActive)}
          aria-current={filters.tab === tab ? "page" : undefined}
          data-testid={`theory-marking-tab-${tab}`}
        >
          {t(tab)}
        </Link>
      ))}
    </nav>
  );
}
