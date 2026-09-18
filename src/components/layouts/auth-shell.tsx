import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { BrandLogo } from "@/components/layouts/brand-logo";
import { LanguageSwitcher } from "@/components/layouts/language-switcher";
import { SectionDecor } from "@/components/public/section-decor";
import styles from "@/components/layouts/auth-shell.module.css";
import { publicRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";

type AuthShellProps = {
  children: ReactNode;
  /** "sm" is the narrower admin sign-in column. */
  width?: "sm" | "md";
};

/**
 * Branded frame for every authentication screen: the official lockup, a way
 * back to the public site, and one card. Deliberately without the public
 * navigation, so admin sign-in can reuse it unchanged.
 */
export async function AuthShell({ children, width = "md" }: AuthShellProps) {
  const t = await getTranslations("auth");

  return (
    <div className={cn("brand-scope", styles.shell)}>
      <SectionDecor variant="auth" />
      <header className={styles.header}>
        <BrandLogo href={publicRoutes.home} variant="horizontal" width={156} eager />
        <div className={styles.headerTools}>
          <LanguageSwitcher variant="onLight" />
          <Link href={publicRoutes.home} className={styles.homeLink}>
            {t("home")}
          </Link>
        </div>
      </header>
      <main id="main-content" tabIndex={-1} className={styles.main}>
        <div className={cn(styles.card, width === "sm" && styles.cardSm)}>
          <span className={styles.cardAccent} aria-hidden="true" />
          <div className={styles.cardBody}>{children}</div>
        </div>
      </main>
      <p className={styles.footer}>{t("tagline")}</p>
    </div>
  );
}

type AuthIntroProps = {
  eyebrow?: string;
  title: string;
  lede?: ReactNode;
};

/** Keeps the heading hierarchy identical on every authentication screen. */
export function AuthIntro({ eyebrow, title, lede }: AuthIntroProps) {
  return (
    <div>
      {eyebrow ? <p className={styles.eyebrow}>{eyebrow}</p> : null}
      <h1 className={styles.title}>{title}</h1>
      {lede ? <p className={styles.lede}>{lede}</p> : null}
    </div>
  );
}
