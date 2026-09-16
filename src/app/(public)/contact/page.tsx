import type { Metadata } from "next";

import { ContactForm } from "@/components/forms/contact-form";
import { PageShell } from "@/components/public/page-shell";
import { Card } from "@/components/ui/card";
import styles from "@/components/public/page-shell.module.css";
import { appConfig } from "@/lib/config";

export const metadata: Metadata = {
  title: "Contact",
};

export default function ContactPage() {
  return (
    <PageShell
      title="Contact"
      lede="Use this page for platform enquiries. Support tickets for signed-in students will be added later."
    >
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
