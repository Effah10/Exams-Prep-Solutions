"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";

import { StudentHelpNav } from "@/components/student/help/student-help-nav";
import styles from "@/components/student/student-help.module.css";
import {
  filterStudentHelpFaqs,
  STUDENT_HELP_FAQ_GROUPS,
  type StudentHelpFaqGroup,
} from "@/lib/support/student-help-faqs";

export function StudentHelpCentreView() {
  const t = useTranslations("student.help");
  const [query, setQuery] = useState("");

  const faqs = useMemo(() => filterStudentHelpFaqs(query), [query]);
  const grouped = useMemo(() => {
    const map = new Map<StudentHelpFaqGroup, typeof faqs>();
    for (const group of STUDENT_HELP_FAQ_GROUPS) {
      map.set(
        group,
        faqs.filter((item) => item.group === group),
      );
    }
    return map;
  }, [faqs]);

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerText}>
          <h1 className={styles.title}>{t("howCanWeHelp")}</h1>
          <p className={styles.lede}>{t("lede")}</p>
        </div>
      </header>

      <StudentHelpNav />

      <section className={styles.section} aria-labelledby="help-centre-heading">
        <div className={styles.sectionHead}>
          <div>
            <h2 id="help-centre-heading" className={styles.sectionTitle}>
              {t("helpCentre")}
            </h2>
            <p className={styles.sectionLede}>{t("helpCentreLede")}</p>
          </div>
        </div>

        <label className={styles.searchLabel}>
          <span className={styles.searchLabelText}>{t("searchFaqs")}</span>
          <input
            type="search"
            className={styles.searchInput}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("searchPlaceholder")}
            autoComplete="off"
          />
        </label>

        {faqs.length === 0 ? (
          <p className={styles.emptyFaqs}>{t("noFaqMatches")}</p>
        ) : (
          <div className={styles.faqGroups}>
            {STUDENT_HELP_FAQ_GROUPS.map((group) => {
              const items = grouped.get(group) ?? [];
              if (items.length === 0) {
                return null;
              }
              return (
                <div key={group}>
                  <h3 className={styles.faqGroupTitle}>{t(`groups.${group}`)}</h3>
                  <div className={styles.faqList}>
                    {items.map((item) => (
                      <details key={item.id} className={styles.faqItem}>
                        <summary className={styles.faqSummary}>
                          {t(`faq.${item.copyKey}.q`)}
                        </summary>
                        <div className={styles.faqBody}>
                          <p>{t(`faq.${item.copyKey}.a`)}</p>
                          {item.links?.length ? (
                            <div className={styles.faqLinks}>
                              {item.links.map((link) => (
                                <Link key={link.href} href={link.href} className={styles.faqLink}>
                                  {t(`links.${link.labelKey}`)}
                                </Link>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      </details>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

/** @deprecated Use StudentHelpCentreView — kept for import compatibility during rename. */
export const StudentHelpView = StudentHelpCentreView;
