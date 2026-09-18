"use client";

import { useLayoutEffect, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";

import { BrandSpinner } from "@/components/public/brand-spinner";
import styles from "@/components/public/home-intro.module.css";

const INTRO_SEEN_KEY = "eps-home-intro-seen";

function subscribe() {
  return () => undefined;
}

function getSnapshot() {
  try {
    return sessionStorage.getItem(INTRO_SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

function getServerSnapshot() {
  return false;
}

/**
 * One-time branded opening overlay for the homepage.
 * Skipped on later visits in this tab, including client navigations back to `/`.
 */
export function HomeIntro() {
  const t = useTranslations("common");
  const alreadySeen = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useLayoutEffect(() => {
    if (alreadySeen) {
      return;
    }

    try {
      sessionStorage.setItem(INTRO_SEEN_KEY, "1");
    } catch {
      // Overlay still plays if storage is unavailable.
    }
  }, [alreadySeen]);

  if (alreadySeen) {
    return null;
  }

  return (
    <div className={styles.overlay} role="presentation" aria-hidden="true">
      <BrandSpinner size="lg" eager />
      <p className={styles.title}>{t("brandName")}</p>
      <p className={styles.subtitle}>{t("tagline")}</p>
    </div>
  );
}
