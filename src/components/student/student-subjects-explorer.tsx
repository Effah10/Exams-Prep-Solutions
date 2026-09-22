"use client";

import { ArrowRight, Search, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useId, useMemo, useState, useTransition } from "react";

import {
  STUDENT_SUBJECT_ICON_BY_KIND,
  subjectTintClass,
} from "@/lib/student/subject-icons";
import {
  filterStudentCatalogue,
  parseSubjectGroup,
  type SubjectGroupFilter,
} from "@/lib/student/subjects-filter";
import {
  contentAvailability,
  studentSubjectDetailHref,
  type SubjectContentCounts,
  type SubjectContentCountsResult,
  type StudentCatalogueSource,
} from "@/lib/student/subjects-links";
import type { PublicSubjectCard } from "@/lib/content/public-subject-display";
import { cn } from "@/utils/cn";
import styles from "@/components/student/student-subjects.module.css";

type StudentSubjectsExplorerProps = {
  countryCode: string;
  countryName: string;
  catalogueSource: StudentCatalogueSource;
  subjects: PublicSubjectCard[];
  counts: SubjectContentCountsResult;
  supportsCoreElectiveFilter: boolean;
  initialQuery: string;
  initialGroup: SubjectGroupFilter;
};

export function StudentSubjectsExplorer({
  countryCode,
  countryName,
  subjects,
  counts,
  supportsCoreElectiveFilter,
  initialQuery,
  initialGroup,
}: StudentSubjectsExplorerProps) {
  const t = useTranslations("student.subjects");
  const tCatalog = useTranslations("public.subjects.catalog");
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const searchId = useId();
  const resultsId = useId();

  const [query, setQuery] = useState(initialQuery);
  const [group, setGroup] = useState<SubjectGroupFilter>(initialGroup);
  const [synced, setSynced] = useState({ initialQuery, initialGroup });

  if (initialQuery !== synced.initialQuery || initialGroup !== synced.initialGroup) {
    setSynced({ initialQuery, initialGroup });
    setQuery(initialQuery);
    setGroup(initialGroup);
  }
  const cards = useMemo(() => {
    return subjects.map((subject) => {
      const nameKey = `${subject.copyKey}.name` as `${typeof subject.copyKey}.name`;
      const focusKey = `${subject.copyKey}.focus` as `${typeof subject.copyKey}.focus`;
      return {
        ...subject,
        label: tCatalog(nameKey),
        focus: tCatalog(focusKey),
      };
    });
  }, [subjects, tCatalog]);

  const { subjects: filtered, suggestion } = useMemo(
    () => filterStudentCatalogue(cards, query, group, locale),
    [cards, query, group, locale],
  );

  const syncUrl = (nextQuery: string, nextGroup: SubjectGroupFilter) => {
    const params = new URLSearchParams();
    if (nextQuery.trim()) {
      params.set("q", nextQuery.trim());
    }
    if (nextGroup !== "all") {
      params.set("group", nextGroup);
    }
    const qs = params.toString();
    startTransition(() => {
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    });
  };

  const clearFilters = () => {
    setQuery("");
    setGroup("all");
    syncUrl("", "all");
  };

  const tintClasses = {
    english: styles.tintEnglish,
    maths: styles.tintMaths,
    science: styles.tintScience,
    social: styles.tintSocial,
    language: styles.tintLanguage,
    agriculture: styles.tintAgriculture,
    business: styles.tintBusiness,
    technical: styles.tintTechnical,
    arts: styles.tintArts,
    home: styles.tintHome,
    religion: styles.tintReligion,
    ict: styles.tintIct,
    geography: styles.tintGeography,
    music: styles.tintMusic,
    humanities: styles.tintHumanities,
  };

  const lede = t("lede");
  const ledeSupport = t("ledeSupport");

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>{t("title")}</h1>
          <p className={styles.lede}>{lede}</p>
          <p className={styles.ledeSupport}>{ledeSupport}</p>
        </div>
        <p className={styles.countryMeta}>
          {t("countryLabel")}: <strong>{countryName}</strong>
          <span className={styles.countryCode}> ({countryCode})</span>
        </p>
      </header>

      <div className={styles.toolbar}>
        <label className={styles.search} htmlFor={searchId}>
          <Search size={16} aria-hidden="true" />
          <span className={styles.srOnly}>{t("searchLabel")}</span>
          <input
            id={searchId}
            type="search"
            value={query}
            placeholder={t("searchPlaceholder")}
            autoComplete="off"
            onChange={(event) => {
              const value = event.target.value;
              setQuery(value);
              syncUrl(value, group);
            }}
          />
          {query ? (
            <button
              type="button"
              className={styles.clearSearch}
              aria-label={t("clearSearch")}
              onClick={() => {
                setQuery("");
                syncUrl("", group);
              }}
            >
              <X size={14} aria-hidden="true" />
            </button>
          ) : null}
        </label>

        {supportsCoreElectiveFilter ? (
          <div className={styles.filters} role="group" aria-label={t("filterLabel")}>
            {(
              [
                ["all", t("filterAll")],
                ["core", t("filterCore")],
                ["elective", t("filterElective")],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={cn(styles.filterChip, group === value && styles.filterChipActive)}
                aria-pressed={group === value}
                onClick={() => {
                  const next = parseSubjectGroup(value);
                  setGroup(next);
                  syncUrl(query, next);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <div className={styles.resultsBar}>
        <p id={resultsId} className={styles.resultsCount} aria-live="polite">
          {pending
            ? t("updating")
            : t("resultsCount", { count: filtered.length })}
        </p>
        {query || group !== "all" ? (
          <button type="button" className={styles.clearAll} onClick={clearFilters}>
            {t("clearFilters")}
          </button>
        ) : null}
      </div>

      {filtered.length === 0 ? (
        <div className={styles.empty} role="status">
          <h2 className={styles.emptyTitle}>{t("emptyTitle")}</h2>
          <p className={styles.emptyBody}>
            {suggestion ? t("emptySuggestion", { suggestion }) : t("emptyBody")}
          </p>
          <button type="button" className={styles.retry} onClick={clearFilters}>
            {t("clearFilters")}
          </button>
        </div>
      ) : (
        <ul className={styles.grid} aria-describedby={resultsId}>
          {filtered.map((subject, index) => {
            const Icon = STUDENT_SUBJECT_ICON_BY_KIND[subject.icon] ?? STUDENT_SUBJECT_ICON_BY_KIND.mathematics;
            const tint = subjectTintClass(subject.slug, subject.icon, tintClasses, index);
            const count =
              counts.status === "ok" && subject.hasLearningSubject && !subject.id.startsWith("catalogue:")
                ? counts.bySubjectId[subject.id]
                : undefined;
            const availability = contentAvailability(
              subject.hasLearningSubject,
              count,
              counts.status === "ok" ? "ok" : counts.status === "error" ? "error" : "missing",
            );

            return (
              <li key={subject.slug}>
                <article className={styles.card}>
                  <div className={styles.cardTop}>
                    <span className={cn(styles.icon, tint)} aria-hidden="true">
                      <Icon size={18} />
                    </span>
                    <div className={styles.cardCopy}>
                      <div className={styles.cardMeta}>
                        <span className={styles.badge}>
                          {subject.isCore ? t("core") : t("elective")}
                        </span>
                      </div>
                      <h2 className={styles.cardTitle}>{subject.label}</h2>
                      <p className={styles.cardFocus}>{subject.focus}</p>
                      <p className={styles.availability}>{availabilityLabel(t, availability, count)}</p>
                    </div>
                  </div>
                  <Link
                    href={studentSubjectDetailHref(subject.slug, {
                      q: query || undefined,
                      group: group === "all" ? undefined : group,
                    })}
                    className={styles.cardAction}
                  >
                    {t("viewSubject")}
                    <ArrowRight size={14} aria-hidden="true" />
                  </Link>
                </article>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function availabilityLabel(
  t: ReturnType<typeof useTranslations<"student.subjects">>,
  availability: ReturnType<typeof contentAvailability>,
  count: SubjectContentCounts | undefined,
) {
  if (availability === "catalogue_only") {
    return t("availabilityCatalogueOnly");
  }
  if (availability === "counts_unavailable") {
    return t("availabilityCountsUnavailable");
  }
  if (availability === "no_content") {
    return t("availabilityNone");
  }
  const totalQuestions = (count?.objectiveCount ?? 0) + (count?.theoryCount ?? 0);
  if (totalQuestions > 0) {
    return t("availabilityQuestions", { count: totalQuestions });
  }
  if ((count?.topicCount ?? 0) > 0) {
    return t("availabilityTopics", { count: count!.topicCount });
  }
  return t("availabilityNone");
}
