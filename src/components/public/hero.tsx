"use client";

import { ArrowRight, BookOpenText, Check, ChevronLeft, ChevronRight, Sparkles, TrendingUp } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { SectionDecor } from "@/components/public/section-decor";
import styles from "@/components/public/home-page.module.css";
import { authRoutes, publicRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";

export function Hero() {
  const t = useTranslations("home.hero");
  const chips = [t("chipSubjects"), t("chipMocks"), t("chipExplanations")];

  return (
    <section className={styles.hero} aria-labelledby="home-hero-heading">
      <SectionDecor variant="hero" />

      <div className={cn("relative z-10 mx-auto max-w-[1280px] px-5 py-14 sm:py-16 lg:py-20", styles.heroInner)}>
        <div className={styles.heroCopy}>
          <span className={cn(styles.eyebrow, styles.reveal, styles.delay0)}>
            <Sparkles aria-hidden="true" size={14} />
            {t("eyebrow")}
          </span>
          <h1
            id="home-hero-heading"
            className={cn(styles.heading, styles.reveal, styles.delay1)}
          >
            {t("title")}
            <span className={styles.headingAccent}>{t("accent")}</span>
          </h1>
          <p className={cn(styles.lede, styles.reveal, styles.delay2)}>{t("lede")}</p>
          <div className={cn(styles.ctaRow, styles.reveal, styles.delay3)}>
            <Button href={authRoutes.register} variant="brand" shape="pill" className={styles.ctaPrimary}>
              {t("startTrial")}
              <ArrowRight aria-hidden="true" size={17} className={styles.ctaIcon} />
            </Button>
            <Button href={publicRoutes.howItWorks} variant="brandOutline" shape="pill" className={styles.ctaSecondary}>
              {t("howItWorks")}
            </Button>
          </div>
          <ul className={cn(styles.chipRow, styles.reveal, styles.delay4)}>
            {chips.map((chip) => (
              <li key={chip} className={styles.chip}>
                <Check aria-hidden="true" size={13} />
                {chip}
              </li>
            ))}
          </ul>
          <p className={cn(styles.footnote, styles.reveal, styles.delay4)}>{t("footnote")}</p>
        </div>
        <div className={styles.visual}>
          <PracticePreview />
        </div>
      </div>
    </section>
  );
}

function PracticePreview() {
  const t = useTranslations("home.preview");
  const options = [t("optionA"), t("optionB"), t("optionC"), t("optionD")];

  return (
    <figure className={styles.stage}>
      <span className={styles.previewTag}>{t("tag")}</span>
      <div className={styles.window} aria-hidden="true">
        <div className={styles.windowTopBar}>
          <span className={styles.dot} />
          <span className={styles.dot} />
          <span className={styles.dot} />
        </div>
        <div className={styles.windowBody}>
          <div className={styles.windowHeaderRow}>
            <span className={styles.subjectPill}>
              <BookOpenText aria-hidden="true" size={13} />
              {t("subject")}
            </span>
            <span className={styles.questionMeta}>{t("questionMeta", { current: 6, total: 20 })}</span>
          </div>
          <div className={styles.progressTrack}>
            <div className={styles.progressFill} style={{ width: "30%" }} />
          </div>
          <p className={styles.questionText}>{t("question")}</p>
          <div className={styles.optionsList}>
            {options.map((option, index) => (
              <div key={option} className={cn(styles.optionRow, index === 0 && styles.optionRowActive)}>
                <span className={styles.optionRadio} />
                <span>{option}</span>
              </div>
            ))}
          </div>
          <div className={styles.windowFooterRow}>
            <span className={styles.navBtn}>
              <ChevronLeft aria-hidden="true" size={15} />
              {t("previous")}
            </span>
            <span className={cn(styles.navBtn, styles.navBtnPrimary)}>
              {t("next")}
              <ChevronRight aria-hidden="true" size={15} />
            </span>
          </div>
        </div>
      </div>
      <div className={styles.sidePanel} aria-hidden="true">
        <span className={styles.sidePanelIcon}>
          <TrendingUp aria-hidden="true" size={16} />
        </span>
        <div>
          <p className={styles.sidePanelLabel}>{t("recommended")}</p>
          <p className={styles.sidePanelValue}>{t("recommendedValue")}</p>
        </div>
      </div>
    </figure>
  );
}
