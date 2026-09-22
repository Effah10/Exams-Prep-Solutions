import Link from "next/link";
import { getTranslations } from "next-intl/server";

import styles from "@/components/student/student-subjects.module.css";
import { studentRoutes } from "@/lib/constants/routes";

export default async function StudentSubjectNotFound() {
  const t = await getTranslations("student.subjects");

  return (
    <div className={styles.errorPanel} role="alert">
      <h1 className={styles.errorTitle}>{t("notFoundTitle")}</h1>
      <p className={styles.errorBody}>{t("notFoundBody")}</p>
      <Link href={studentRoutes.subjects} className={styles.retry}>
        {t("backToSubjects")}
      </Link>
    </div>
  );
}
