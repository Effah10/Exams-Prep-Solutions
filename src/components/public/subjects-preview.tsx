"use client";

import { ArrowRight, BookOpenText, Calculator, FlaskConical, Landmark } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { RevealOnView } from "@/components/public/reveal-on-view";
import { SectionDecor } from "@/components/public/section-decor";
import styles from "@/components/public/home-page.module.css";
import { publicRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";

const tints = [styles.tintBlue, styles.tintGreen, styles.tintGold, styles.tintDeep];

export function SubjectsPreview() {
  const t = useTranslations("home.subjects");
  const subjects = [
    { name: t("english"), description: t("englishDesc"), icon: BookOpenText },
    { name: t("maths"), description: t("mathsDesc"), icon: Calculator },
    { name: t("science"), description: t("scienceDesc"), icon: FlaskConical },
    { name: t("social"), description: t("socialDesc"), icon: Landmark },
  ];

  return (
    <section aria-labelledby="home-subjects-heading" className={styles.subjects}>
      <SectionDecor variant="subjects" />
      <RevealOnView className="relative z-[1] mx-auto max-w-[1280px] px-5 pt-16 pb-8 sm:pt-20 sm:pb-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-xl">
            <span className={styles.sectionEyebrow}>{t("eyebrow")}</span>
            <h2 id="home-subjects-heading" className={styles.sectionHeading}>
              {t("title")}
            </h2>
            <p className={styles.sectionLede}>{t("lede")}</p>
          </div>
          <Link
            href={publicRoutes.subjects}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#219653] transition-colors duration-200 hover:text-[#01357B] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#01357B]"
          >
            {t("browse")}
            <ArrowRight aria-hidden="true" size={16} />
          </Link>
        </div>
        <ul className="mt-9 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {subjects.map((subject, index) => {
            const Icon = subject.icon;

            return (
              <li key={subject.name} className={styles.revealItem}>
                <Link href={publicRoutes.subjects} className={styles.subjectTile}>
                  <span className={cn(styles.subjectIconWrap, tints[index % tints.length])} aria-hidden="true">
                    <Icon size={20} />
                  </span>
                  <div>
                    <p className={styles.subjectName}>{subject.name}</p>
                    <p className={styles.subjectDesc}>{subject.description}</p>
                  </div>
                  <span className={styles.subjectArrowRow} aria-hidden="true">
                    {t("practiseNow")}
                    <ArrowRight size={14} className={styles.subjectArrowIcon} />
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </RevealOnView>
    </section>
  );
}
