"use client";

import { ArrowLeft, BookOpen, GraduationCap, Target } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { BrandLogo } from "@/components/layouts/brand-logo";
import { LanguageSwitcher } from "@/components/layouts/language-switcher";
import styles from "@/components/auth/login-experience.module.css";
import { publicRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";

/**
 * Filenames in public/images have been misleading. This path is the
 * individual student at a library desk, confirmed by inspecting the file.
 */
const LOGIN_PHOTO = "/images/African students studying together laptop.jpg";

const HIGHLIGHTS = [
  { titleKey: "highlightPractice" as const, ledeKey: "highlightPracticeLede" as const, Icon: Target },
  { titleKey: "highlightExplanations" as const, ledeKey: "highlightExplanationsLede" as const, Icon: BookOpen },
  { titleKey: "highlightExam" as const, ledeKey: "highlightExamLede" as const, Icon: GraduationCap },
];

type LoginExperienceProps = {
  children: ReactNode;
};

export function LoginExperience({ children }: LoginExperienceProps) {
  const t = useTranslations("auth.login");
  const tAuth = useTranslations("auth");

  return (
    <div className={cn("brand-scope", styles.experience)}>
      <header className={styles.mobileBar}>
        <div className={styles.mobileBrand}>
          <Link href={publicRoutes.home} className={styles.mobileBack}>
            <ArrowLeft aria-hidden="true" size={16} />
            <span>{t("backHome")}</span>
          </Link>
          <BrandLogo href={publicRoutes.home} variant="horizontal" width={112} eager className={styles.mobileLogo} />
        </div>
        <LanguageSwitcher variant="onLight" />
      </header>

      <aside className={styles.panel}>
        <div className={styles.photo}>
          <Image
            src={LOGIN_PHOTO}
            alt={t("photoAlt")}
            fill
            priority
            sizes="(min-width: 960px) 44vw, 0px"
            className={styles.photoImage}
          />
          <div className={styles.veil} aria-hidden="true" />
        </div>
        <div className={styles.nav}>
          <Link href={publicRoutes.home} className={styles.back}>
            <ArrowLeft aria-hidden="true" size={16} />
            {t("backHome")}
          </Link>
        </div>
        <div className={styles.brand}>
          <div className={styles.logoPlate}>
            <BrandLogo href={publicRoutes.home} variant="horizontal" width={120} eager />
          </div>
          <div className={styles.copy}>
            <p className={styles.eyebrow}>{t("studentPortal")}</p>
            <p className={styles.panelTitle}>{t("panelTitle")}</p>
            <p className={styles.panelLede}>{t("panelLede")}</p>
          </div>
        </div>
        <ul className={styles.highlights}>
          {HIGHLIGHTS.map(({ titleKey, ledeKey, Icon }) => (
            <li key={titleKey} className={styles.highlight}>
              <span className={styles.highlightIcon}>
                <Icon aria-hidden="true" size={16} />
              </span>
              <span className={styles.highlightCopy}>
                <span className={styles.highlightTitle}>{t(titleKey)}</span>
                <span className={styles.highlightLede}>{t(ledeKey)}</span>
              </span>
            </li>
          ))}
        </ul>
        <p className={styles.brandLine}>{tAuth("tagline")}</p>
      </aside>

      <main id="main-content" tabIndex={-1} className={styles.pane}>
        <div className={styles.locale}>
          <LanguageSwitcher variant="onLight" />
        </div>
        <div className={styles.column}>
          <div className={styles.intro}>
            <p className={styles.introEyebrow}>{t("studentPortal")}</p>
            <h1 className={styles.title}>{t("title")}</h1>
            <p className={styles.lede}>{t("lede")}</p>
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}
