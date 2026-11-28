"use client";

import { ArrowRight, ChevronRight, Search, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useId, useMemo, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import {
  STUDENT_SUBJECT_ICON_BY_KIND,
  subjectTintClass,
  type SubjectTintClasses,
} from "@/lib/student/subject-icons";
import { STUDENT_PIN_LIMIT } from "@/lib/student/subject-pins";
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
import {
  isSubjectLaunched,
  partitionSubjectsForLaunch,
  subjectLaunchAccess,
} from "@/lib/student/subject-launch";
import type { PublicSubjectCard } from "@/lib/content/public-subject-display";
import { SubjectPinButton } from "@/components/student/subject-pin-button";
import { cn } from "@/utils/cn";
import styles from "@/components/student/student-subjects.module.css";

type StudentSubjectsExplorerProps = {
  countryCode: string;
  countryName: string;
  catalogueSource: StudentCatalogueSource;
  subjects: PublicSubjectCard[];
  counts: SubjectContentCountsResult;
  /** Subject slugs with at least one student-accessible published paper. */
  paperSubjectSlugs?: string[];
  supportsCoreElectiveFilter: boolean;
  initialQuery: string;
  initialGroup: SubjectGroupFilter;
  pinnedSlugs: string[];
  /** Dev-fixture only: seed the pin status banner for screenshots. */
  fixturePinNotice?: "unavailable" | "limit";
};

type LabeledSubject = PublicSubjectCard & { label: string; focus: string };

export function StudentSubjectsExplorer({
  countryCode,
  countryName,
  subjects,
  counts,
  paperSubjectSlugs = [],
  supportsCoreElectiveFilter,
  initialQuery,
  initialGroup,
  pinnedSlugs,
  fixturePinNotice,
}: StudentSubjectsExplorerProps) {
  const t = useTranslations("student.subjects");
  const tCatalog = useTranslations("public.subjects.catalog");
  const tPins = useTranslations("student.pins");
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const searchId = useId();
  const resultsId = useId();

  const [query, setQuery] = useState(initialQuery);
  const [group, setGroup] = useState<SubjectGroupFilter>(initialGroup);
  const [synced, setSynced] = useState({ initialQuery, initialGroup });
  const [localPins, setLocalPins] = useState(pinnedSlugs);
  const [syncedPins, setSyncedPins] = useState(pinnedSlugs);
  const [pinStatus, setPinStatus] = useState<{ kind: "ok" | "error"; message: string } | null>(
    () => {
      if (fixturePinNotice === "unavailable") {
        return { kind: "error", message: tPins("unavailable") };
      }
      if (fixturePinNotice === "limit") {
        return { kind: "error", message: tPins("limitReached", { max: STUDENT_PIN_LIMIT }) };
      }
      return null;
    },
  );

  if (initialQuery !== synced.initialQuery || initialGroup !== synced.initialGroup) {
    setSynced({ initialQuery, initialGroup });
    setQuery(initialQuery);
    setGroup(initialGroup);
  }
  if (pinnedSlugs !== syncedPins) {
    setSyncedPins(pinnedSlugs);
    setLocalPins(pinnedSlugs);
  }

  const paperSlugSet = useMemo(() => new Set(paperSubjectSlugs), [paperSubjectSlugs]);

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

  const pinnedSet = useMemo(() => new Set(localPins), [localPins]);
  const pinnedCount = localPins.length;

  const { subjects: filtered, suggestion } = useMemo(
    () => filterStudentCatalogue(cards, query, group, locale),
    [cards, query, group, locale],
  );

  const { launched: launchedFiltered, comingSoon: comingSoonFiltered } = useMemo(
    () => partitionSubjectsForLaunch(filtered),
    [filtered],
  );
  const showLaunchLayout = !query.trim() && group === "all";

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
          <details className={styles.ledeDetails}>
            <summary className={styles.ledeSummary}>{t("syllabusDetails")}</summary>
            <p className={styles.ledeSupport}>{ledeSupport}</p>
          </details>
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
            enterKeyHint="search"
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
            : t("resultsCount", {
                count: showLaunchLayout ? launchedFiltered.length : filtered.length,
              })}
        </p>
        {query || group !== "all" ? (
          <button type="button" className={styles.clearAll} onClick={clearFilters}>
            {t("clearFilters")}
          </button>
        ) : null}
      </div>

      <div className={styles.pinStatus} aria-live="polite" aria-atomic="true">
        {pinStatus ? (
          <p
            className={pinStatus.kind === "error" ? styles.pinStatusError : styles.pinStatusOk}
            role={pinStatus.kind === "error" ? "alert" : "status"}
          >
            {pinStatus.message}
          </p>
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
      ) : showLaunchLayout ? (
        <>
          <ul className={styles.grid} aria-describedby={resultsId}>
            {launchedFiltered.map((subject, index) =>
              renderSubjectCard({
                subject,
                index,
                clickable: true,
                paperSlugSet,
                counts,
                query,
                group,
                t,
                tintClasses,
                pinnedSet,
                pinnedCount,
                setLocalPins,
                setPinStatus,
              }),
            )}
          </ul>
          {comingSoonFiltered.length > 0 ? (
            <details className={styles.comingSoonDetails}>
              <summary className={styles.comingSoonSummary}>
                {t("comingSoonSection")}
                <span className={styles.comingSoonCount}>{comingSoonFiltered.length}</span>
              </summary>
              <p className={styles.comingSoonHint}>{t("comingSoonSectionHint")}</p>
              <ul className={styles.grid}>
                {comingSoonFiltered.map((subject, index) =>
                  renderSubjectCard({
                    subject,
                    index: launchedFiltered.length + index,
                    clickable: false,
                    paperSlugSet,
                    counts,
                    query,
                    group,
                    t,
                    tintClasses,
                    pinnedSet,
                    pinnedCount,
                    setLocalPins,
                    setPinStatus,
                  }),
                )}
              </ul>
            </details>
          ) : null}
        </>
      ) : (
        <ul className={styles.grid} aria-describedby={resultsId}>
          {filtered.map((subject, index) =>
            renderSubjectCard({
              subject,
              index,
              clickable: isSubjectLaunched(subject.slug),
              paperSlugSet,
              counts,
              query,
              group,
              t,
              tintClasses,
              pinnedSet,
              pinnedCount,
              setLocalPins,
              setPinStatus,
            }),
          )}
        </ul>
      )}
    </div>
  );
}

function renderSubjectCard({
  subject,
  index,
  clickable,
  paperSlugSet,
  counts,
  query,
  group,
  t,
  tintClasses,
  pinnedSet,
  pinnedCount,
  setLocalPins,
  setPinStatus,
}: {
  subject: LabeledSubject;
  index: number;
  clickable: boolean;
  paperSlugSet: Set<string>;
  counts: SubjectContentCountsResult;
  query: string;
  group: SubjectGroupFilter;
  t: ReturnType<typeof useTranslations<"student.subjects">>;
  tintClasses: SubjectTintClasses;
  pinnedSet: Set<string>;
  pinnedCount: number;
  setLocalPins: (slugs: string[]) => void;
  setPinStatus: (status: { kind: "ok" | "error"; message: string } | null) => void;
}) {
  const Icon = STUDENT_SUBJECT_ICON_BY_KIND[subject.icon] ?? STUDENT_SUBJECT_ICON_BY_KIND.mathematics;
  const tint = subjectTintClass(subject.slug, subject.icon, tintClasses, index);
  const count =
    counts.status === "ok" && subject.hasLearningSubject && !subject.id.startsWith("catalogue:")
      ? counts.bySubjectId[subject.id]
      : undefined;
  const contentState = contentAvailability(
    subject.hasLearningSubject,
    count,
    counts.status === "ok" ? "ok" : counts.status === "error" ? "error" : "missing",
  );
  const launch = subjectLaunchAccess(subject.slug, paperSlugSet.has(subject.slug));
  const href = studentSubjectDetailHref(subject.slug, {
    q: query || undefined,
    group: group === "all" ? undefined : group,
  });
  const availabilityText =
    launch === "coming_soon"
      ? t("availabilityComingSoon")
      : launch === "papers_coming_soon"
        ? t("availabilityPapersComingSoon")
        : availabilityLabel(t, contentState, count);
  const groupLabel = subject.isCore ? t("core") : t("elective");

  return (
    <li key={subject.slug} className={styles.cardItem}>
      <article
        className={cn(styles.card, !clickable && styles.cardSoon)}
        aria-disabled={clickable ? undefined : true}
        data-launch={launch}
      >
        <div className={styles.cardTop}>
          <span className={cn(styles.icon, tint)} aria-hidden="true">
            <Icon size={18} />
          </span>
          <div className={styles.cardCopy}>
            <div className={styles.cardMeta}>
              <span className={styles.badge}>{groupLabel}</span>
              {launch === "coming_soon" ? <span className={styles.badge}>{t("availabilityComingSoon")}</span> : null}
            </div>
            <h2 className={styles.cardTitle}>{subject.label}</h2>
            <p className={styles.cardFocus}>{subject.focus}</p>
            <p className={styles.availability}>{availabilityText}</p>
          </div>
          {clickable ? <ChevronRight className={styles.cardChevron} size={18} aria-hidden="true" /> : null}
        </div>
        {clickable ? (
          <div className={styles.cardFooter}>
            <Button href={href} variant="secondary" className={styles.cardAction}>
              {t("viewSubject")}
              <ArrowRight size={14} aria-hidden="true" />
            </Button>
            <div className={styles.cardPinSlot}>
              <SubjectPinButton
                slug={subject.slug}
                subjectLabel={subject.label}
                pinned={pinnedSet.has(subject.slug)}
                pinnedCount={pinnedCount}
                compact
                onPinsChange={(slugs) => {
                  setLocalPins(slugs);
                  setPinStatus(null);
                }}
                onError={(message) => setPinStatus({ kind: "error", message })}
                onAnnounced={(message) => setPinStatus({ kind: "ok", message })}
              />
            </div>
          </div>
        ) : null}
        {clickable ? (
          <Link
            href={href}
            prefetch
            className={styles.cardMobileHit}
            aria-label={`${subject.label}. ${groupLabel}. ${availabilityText}`}
          />
        ) : (
          <span className={styles.cardMobileHit} aria-hidden="true" />
        )}
      </article>
    </li>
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
