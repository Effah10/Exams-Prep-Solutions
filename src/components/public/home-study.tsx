"use client";

import { ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";

import { HomeStudySlideshow } from "@/components/public/home-study-slideshow";
import { RevealOnView } from "@/components/public/reveal-on-view";
import { SectionDecor } from "@/components/public/section-decor";
import { Button } from "@/components/ui/button";
import styles from "@/components/public/home-page.module.css";
import { publicRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";

export function HomeStudy() {
  const t = useTranslations("home.study");

  return (
    <section aria-labelledby="home-study-heading" className={styles.study}>
      <SectionDecor variant="study" />
      <RevealOnView className="relative z-[1] mx-auto max-w-[1280px] px-5 py-16 sm:py-20">
        <div className={styles.studyGrid}>
          <figure className={cn(styles.studyFigure, styles.revealItem)}>
            <HomeStudySlideshow />
          </figure>

          <div className={styles.revealItem}>
            <span className={styles.sectionEyebrow}>{t("eyebrow")}</span>
            <h2 id="home-study-heading" className={styles.sectionHeading}>
              {t("title")}
            </h2>
            <p className={styles.sectionLede}>{t("lede")}</p>
            <div className={styles.studyCta}>
              <Button
                href={publicRoutes.howItWorks}
                variant="brand"
                shape="pill"
                className={styles.ctaPrimary}
              >
                {t("cta")}
                <ArrowRight aria-hidden="true" size={17} className={styles.ctaIcon} />
              </Button>
            </div>
          </div>
        </div>
      </RevealOnView>
    </section>
  );
}
