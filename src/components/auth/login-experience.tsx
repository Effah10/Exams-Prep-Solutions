"use client";

import { ArrowLeft, BookOpen, ClipboardList, GraduationCap, LifeBuoy, Shield, Target } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { BrandLogo } from "@/components/layouts/brand-logo";
import { LanguageSwitcher } from "@/components/layouts/language-switcher";
import styles from "@/components/auth/login-experience.module.css";
import { adminRoutes, authRoutes, publicRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";

/**
 * Filenames in public/images have been misleading. This path is the
 * individual student at a library desk, confirmed by inspecting the file.
 */
const STUDENT_PHOTO = "/images/African students studying together laptop.jpg";

/**
 * Group working around a laptop. Used as a decorative collaboration scene,
 * not as a portrait of staff or administrators.
 */
const ADMIN_PHOTO = "/images/students-studying.png";

const STUDENT_HIGHLIGHTS = [
  { titleKey: "highlightPractice" as const, ledeKey: "highlightPracticeLede" as const, Icon: Target },
  { titleKey: "highlightExplanations" as const, ledeKey: "highlightExplanationsLede" as const, Icon: BookOpen },
  { titleKey: "highlightExam" as const, ledeKey: "highlightExamLede" as const, Icon: GraduationCap },
];

const ADMIN_HIGHLIGHTS = [
  { titleKey: "highlightContent" as const, ledeKey: "highlightContentLede" as const, Icon: ClipboardList },
  { titleKey: "highlightSupport" as const, ledeKey: "highlightSupportLede" as const, Icon: LifeBuoy },
  { titleKey: "highlightOversight" as const, ledeKey: "highlightOversightLede" as const, Icon: Shield },
];

type LoginExperienceProps = {
  children: ReactNode;
  variant?: "student" | "admin" | "register" | "recovery";
  tone?: "student" | "admin";
  title?: string;
  lede?: string;
};

export function LoginExperience({
  children,
  variant = "student",
  tone = "student",
  title,
  lede,
}: LoginExperienceProps) {
  const isRecovery = variant === "recovery";
  const isAdmin = variant === "admin" || (isRecovery && tone === "admin");
  const isRegister = variant === "register";
  const t = useTranslations(isAdmin && !isRecovery ? "auth.admin" : isRegister ? "auth.register" : "auth.login");
  const tRecovery = useTranslations("auth.recovery");
  const label = t as unknown as (key: string) => string;
  const tAuth = useTranslations("auth");
  const highlights = isAdmin && !isRecovery ? ADMIN_HIGHLIGHTS : isRegister || isRecovery ? [] : STUDENT_HIGHLIGHTS;
  const leftEyebrow = isRecovery
    ? isAdmin
      ? tRecovery("adminEyebrow")
      : tRecovery("eyebrow")
    : isAdmin || isRegister
      ? label("eyebrow")
      : label("studentPortal");
  const rightEyebrow = isRecovery || isRegister ? null : isAdmin ? label("accessEyebrow") : label("studentPortal");
  const panelTitle = isRecovery
    ? isAdmin
      ? tRecovery("adminPanelTitle")
      : tRecovery("panelTitle")
    : label("panelTitle");
  const panelLede = isRecovery
    ? isAdmin
      ? tRecovery("adminPanelLede")
      : tRecovery("panelLede")
    : label("panelLede");
  const photoAlt = isRecovery ? (isAdmin ? tRecovery("adminPhotoAlt") : tRecovery("photoAlt")) : label("photoAlt");
  const backHref = isRecovery ? (isAdmin ? adminRoutes.login : authRoutes.login) : publicRoutes.home;
  const backLabel = isRecovery ? tRecovery("backLogin") : label("backHome");

  return (
    <div className={cn("brand-scope", styles.experience, isAdmin && styles.admin, isRegister && styles.register, isRecovery && styles.recovery)}>
      <header className={styles.mobileBar}>
        <div className={styles.mobileBrand}>
          <Link href={backHref} className={styles.mobileBack}>
            <ArrowLeft aria-hidden="true" size={16} />
            <span>{backLabel}</span>
          </Link>
          <BrandLogo href={publicRoutes.home} variant="horizontal" width={112} eager className={styles.mobileLogo} />
        </div>
        <LanguageSwitcher variant="onLight" />
      </header>

      <aside className={styles.panel}>
        <div className={styles.photo}>
          <Image
            src={isAdmin ? ADMIN_PHOTO : STUDENT_PHOTO}
            alt={photoAlt}
            fill
            priority
            sizes="(min-width: 960px) 44vw, 0px"
            className={styles.photoImage}
          />
          <div className={styles.veil} aria-hidden="true" />
        </div>
        <div className={styles.nav}>
          <Link href={backHref} className={styles.back}>
            <ArrowLeft aria-hidden="true" size={16} />
            {backLabel}
          </Link>
        </div>
        <div className={styles.brand}>
          <div className={styles.logoPlate}>
            <BrandLogo href={publicRoutes.home} variant="horizontal" width={120} eager />
          </div>
          <div className={styles.copy}>
            <p className={styles.eyebrow}>{leftEyebrow}</p>
            <p className={styles.panelTitle}>{panelTitle}</p>
            <p className={styles.panelLede}>{panelLede}</p>
          </div>
        </div>
        {highlights.length > 0 ? (
          <ul className={styles.highlights}>
            {highlights.map(({ titleKey, ledeKey, Icon }) => (
              <li key={titleKey} className={styles.highlight}>
                <span className={styles.highlightIcon}>
                  <Icon aria-hidden="true" size={16} />
                </span>
                <span className={styles.highlightCopy}>
                  <span className={styles.highlightTitle}>{label(titleKey)}</span>
                  <span className={styles.highlightLede}>{label(ledeKey)}</span>
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        <p className={styles.brandLine}>{tAuth("tagline")}</p>
      </aside>

      <main id="main-content" tabIndex={-1} className={styles.pane}>
        <div className={styles.locale}>
          <LanguageSwitcher variant="onLight" />
        </div>
        <div className={styles.column}>
          <div className={styles.intro}>
            {rightEyebrow ? <p className={styles.introEyebrow}>{rightEyebrow}</p> : null}
            <h1 className={styles.title}>{title ?? (isRecovery ? tRecovery("title") : label("title"))}</h1>
            <p className={styles.lede}>{lede ?? (isRecovery ? tRecovery("lede") : label("lede"))}</p>
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}
