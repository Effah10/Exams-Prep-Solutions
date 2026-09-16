import type { Metadata } from "next";
import Link from "next/link";

import { PageShell } from "@/components/public/page-shell";
import styles from "@/components/public/page-shell.module.css";
import { publicRoutes } from "@/lib/constants/routes";

export const metadata: Metadata = {
  title: "Subjects",
};

const subjects = ["English Language", "Mathematics", "Integrated Science", "Social Studies"];

export default function SubjectsPage() {
  return (
    <PageShell
      title="Subjects"
      lede="A fuller subject experience will be designed here next. The four core subjects are listed below."
    >
      <ul className={styles.list}>
        {subjects.map((subject) => (
          <li key={subject} className={styles.listItem}>
            {subject}
          </li>
        ))}
      </ul>
      <p className="mt-8">
        <Link href={publicRoutes.home} className={styles.backLink}>
          Back to home
        </Link>
      </p>
    </PageShell>
  );
}
