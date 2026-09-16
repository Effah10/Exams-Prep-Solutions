import type { Metadata } from "next";

import { PageShell } from "@/components/public/page-shell";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import styles from "@/components/public/page-shell.module.css";
import { appConfig } from "@/lib/config";
import { authRoutes } from "@/lib/constants/routes";

export const metadata: Metadata = {
  title: "Pricing",
};

export default function PricingPage() {
  return (
    <PageShell
      title="Pricing"
      lede={`Students begin with a ${appConfig.trialDays}-day trial. Paid plans will control subject access, mock exams, retakes and daily AI limits.`}
    >
      <Card>
        <h2 className={styles.sectionTitle}>Trial first, plans next</h2>
        <p className={styles.prose}>
          Plan names and prices will be stored in the database during the subscriptions stage. This
          page does not invent commercial prices before those records exist.
        </p>
        <div className="mt-5">
          <Button href={authRoutes.register} variant="brand" shape="pill">
            Start free trial
          </Button>
        </div>
      </Card>
    </PageShell>
  );
}
