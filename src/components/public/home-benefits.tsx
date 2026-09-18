"use client";

import { BookOpenCheck, LineChart, MessageSquareText } from "lucide-react";
import { useTranslations } from "next-intl";

import { RevealOnView } from "@/components/public/reveal-on-view";
import { SectionDecor } from "@/components/public/section-decor";
import styles from "@/components/public/home-page.module.css";
import { cn } from "@/utils/cn";

export function HomeBenefits() {
  const t = useTranslations("home.benefits");
  const benefits = [
    { title: t("practiseTitle"), description: t("practiseBody"), icon: BookOpenCheck },
    { title: t("reviewTitle"), description: t("reviewBody"), icon: MessageSquareText },
    { title: t("progressTitle"), description: t("progressBody"), icon: LineChart },
  ];

  return (
    <section aria-labelledby="home-benefits-heading" className={styles.benefits}>
      <SectionDecor variant="benefits" />
      <RevealOnView className="relative z-[1] mx-auto max-w-[1280px] px-5 py-16 sm:py-20">
        <div className="max-w-2xl">
          <span className={styles.sectionEyebrow}>{t("eyebrow")}</span>
          <h2 id="home-benefits-heading" className={styles.sectionHeading}>
            {t("title")}
          </h2>
        </div>
        <ul className="mt-10 grid gap-5 sm:grid-cols-3">
          {benefits.map((benefit) => {
            const Icon = benefit.icon;

            return (
              <li key={benefit.title} className={styles.revealItem}>
                <div className={styles.benefitCard}>
                  <span className={styles.benefitIcon} aria-hidden="true">
                    <Icon size={24} />
                  </span>
                  <div>
                    <p className={cn(styles.benefitTitle)}>{benefit.title}</p>
                    <p className={styles.benefitDesc}>{benefit.description}</p>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </RevealOnView>
    </section>
  );
}
