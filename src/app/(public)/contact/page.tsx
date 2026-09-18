import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { ContactForm } from "@/components/forms/contact-form";
import { PageShell } from "@/components/public/page-shell";
import { Card } from "@/components/ui/card";
import styles from "@/components/public/page-shell.module.css";
import { appConfig } from "@/lib/config";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("contact") };
}

export default async function ContactPage() {
  const t = await getTranslations("public.contact");

  return (
    <PageShell title={t("title")} lede={t("lede")}>
      <Card>
        <p className={styles.sectionTitle}>{appConfig.organisation}</p>
        <address className={`${styles.prose} not-italic`}>{appConfig.address}</address>
        <div className="mt-6">
          <ContactForm />
        </div>
      </Card>
    </PageShell>
  );
}
