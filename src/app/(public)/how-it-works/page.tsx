import type { Metadata } from "next";
import Link from "next/link";

import { PageShell } from "@/components/public/page-shell";
import styles from "@/components/public/page-shell.module.css";
import { publicRoutes } from "@/lib/constants/routes";

export const metadata: Metadata = {
  title: "How it works",
};

export default function HowItWorksPage() {
  return (
    <PageShell
      title="How it works"
      lede="This page is a placeholder. The practice path will be designed here next."
    >
      <Link href={publicRoutes.home} className={styles.backLink}>
        Back to home
      </Link>
    </PageShell>
  );
}
