import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { PageShell } from "@/components/public/page-shell";
import { Card } from "@/components/ui/card";
import styles from "@/components/public/page-shell.module.css";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("faq") };
}

export default async function FaqPage() {
  const t = await getTranslations("public.faq");
  const faqs = [
    { question: t("q1"), answer: t("a1") },
    { question: t("q2"), answer: t("a2") },
    { question: t("q3"), answer: t("a3") },
    { question: t("q4"), answer: t("a4") },
    { question: t("q5"), answer: t("a5") },
  ];

  return (
    <PageShell title={t("title")}>
      <dl className="space-y-4">
        {faqs.map((item) => (
          <Card key={item.question} as="div">
            <dt className={styles.sectionTitle}>{item.question}</dt>
            <dd className={styles.prose}>{item.answer}</dd>
          </Card>
        ))}
      </dl>
    </PageShell>
  );
}
