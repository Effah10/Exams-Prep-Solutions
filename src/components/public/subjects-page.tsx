"use client";

import {
  ArrowRight,
  BookMarked,
  BookOpenText,
  Briefcase,
  Calculator,
  FlaskConical,
  Globe,
  Home,
  Landmark,
  Monitor,
  Music,
  Palette,
  Search,
  Sparkles,
  Sprout,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type RefObject,
} from "react";

import { SubjectsIllustration } from "@/components/public/subjects-illustration";
import { useSectionMotion } from "@/components/public/how-it-works-motion";
import { RevealOnView } from "@/components/public/reveal-on-view";
import { SectionDecor } from "@/components/public/section-decor";
import { Button } from "@/components/ui/button";
import {
  searchCatalogue,
  sortCatalogueSubjects,
  type GhanaWassceCopyKey,
  type GhanaWassceIconKind,
  type PublicSubjectCard,
  type SubjectGroupFilter,
} from "@/lib/content/public-subject-display";
import { authRoutes, publicRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";
import styles from "@/components/public/subjects-page.module.css";

const TINTS = [styles.tintBlue, styles.tintGreen, styles.tintGold, styles.tintDeep] as const;

const ICON_BY_KIND: Record<GhanaWassceIconKind, LucideIcon> = {
  language: BookOpenText,
  mathematics: Calculator,
  science: FlaskConical,
  humanities: Landmark,
  agriculture: Sprout,
  business: Briefcase,
  technical: Wrench,
  arts: Palette,
  home: Home,
  religion: BookMarked,
  ict: Monitor,
  geography: Globe,
  music: Music,
};

type SubjectsViewProps = {
  subjects: PublicSubjectCard[];
  signedInHref?: string;
  initialQuery?: string;
  initialGroup?: SubjectGroupFilter;
};

type CatalogueCard = PublicSubjectCard & {
  label: string;
  focus: string;
  Icon: LucideIcon;
  tint: string;
};

function motionClass(entered: boolean, live: boolean, reduced: boolean) {
  return cn(entered && styles.motionEntered, live && styles.motionLive, reduced && styles.motionStatic);
}

function isFinePointer(event: PointerEvent<HTMLElement>) {
  return event.pointerType === "mouse" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function trackCardPointer(event: PointerEvent<HTMLElement>) {
  if (!isFinePointer(event)) {
    return;
  }

  const el = event.currentTarget;
  const rect = el.getBoundingClientRect();
  const x = (event.clientX - rect.left) / Math.max(rect.width, 1);
  const y = (event.clientY - rect.top) / Math.max(rect.height, 1);

  el.style.setProperty("--mx", `${(x * 100).toFixed(2)}%`);
  el.style.setProperty("--my", `${(y * 100).toFixed(2)}%`);
  el.style.setProperty("--lift", "-5px");
}

function resetCardPointer(event: PointerEvent<HTMLElement>) {
  event.currentTarget.style.setProperty("--lift", "0px");
}

function catalogCopy(
  t: ReturnType<typeof useTranslations<"public.subjects.catalog">>,
  copyKey: GhanaWassceCopyKey,
) {
  const nameKey = `${copyKey}.name` as `${GhanaWassceCopyKey}.name`;
  const focusKey = `${copyKey}.focus` as `${GhanaWassceCopyKey}.focus`;

  return {
    label: t(nameKey),
    focus: t(focusKey),
  };
}

export function SubjectsView({ subjects, signedInHref, initialQuery = "", initialGroup = "all" }: SubjectsViewProps) {
  return (
    <>
      <SubjectsHero />
      <div className={styles.band}>
        <SubjectsExplorer
          subjects={subjects}
          signedInHref={signedInHref}
          initialQuery={initialQuery}
          initialGroup={initialGroup}
        />
      </div>
      <SubjectsClose />
    </>
  );
}

function SubjectsHero() {
  const t = useTranslations("public.subjects.hero");
  const { ref, entered, live, reduced } = useSectionMotion({ eager: true });

  return (
    <section
      ref={ref as RefObject<HTMLElement>}
      className={cn(styles.hero, motionClass(entered, live, reduced))}
      aria-labelledby="subjects-hero-heading"
    >
      <SectionDecor variant="subjectsHero" />
      <div className={cn(styles.inner, styles.heroInner)}>
        <div>
          <span className={cn(styles.eyebrow, styles.heroCopy, styles.delay0)}>
            <Sparkles aria-hidden="true" size={14} />
            {t("eyebrow")}
          </span>
          <h1 id="subjects-hero-heading" className={cn(styles.heading, styles.heroCopy, styles.delay1)}>
            {t("title")}
          </h1>
          <p className={cn(styles.lede, styles.heroCopy, styles.delay2)}>{t("lede")}</p>
        </div>
        <SubjectsIllustration label={t("illustrationLabel")} />
      </div>
      <svg className={styles.heroWave} viewBox="0 0 1440 56" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 28C180 52 360 4 540 20C720 36 900 56 1080 36C1260 16 1350 8 1440 22V56H0Z" fill="currentColor" />
      </svg>
    </section>
  );
}

function SubjectsExplorer({
  subjects,
  signedInHref,
  initialQuery = "",
  initialGroup = "all",
}: SubjectsViewProps) {
  const tFinder = useTranslations("public.subjects.finder");
  const tCatalogue = useTranslations("public.subjects.catalogue");
  const tCatalog = useTranslations("public.subjects.catalog");
  const tOverview = useTranslations("public.subjects.overview");
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const searchId = useId();
  const resultsId = useId();
  const overviewTitleId = useId();
  const filtersRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const {
    ref: finderRef,
    entered: finderEntered,
    live: finderLive,
    reduced: finderReduced,
  } = useSectionMotion();
  const {
    ref: catalogueRef,
    entered: catalogueEntered,
    live: catalogueLive,
    reduced: catalogueReduced,
  } = useSectionMotion();
  const [query, setQuery] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery);
  const [group, setGroupState] = useState<SubjectGroupFilter>(initialGroup);
  const [announcedCount, setAnnouncedCount] = useState<number | null>(null);
  const [thumb, setThumb] = useState({ left: 0, top: 0, width: 0, height: 0 });
  const [filterMotion, setFilterMotion] = useState(false);
  const [overview, setOverview] = useState<CatalogueCard | null>(null);
  const [hasMoreBelow, setHasMoreBelow] = useState(false);
  const [revealMode, setRevealMode] = useState<"off" | "enter" | "settled">("off");
  const revealSettledRef = useRef(false);
  const skipFilterMotion = useRef(true);

  const cards = useMemo(() => {
    const mapped = subjects.map((subject, index) => {
      const copy = catalogCopy(tCatalog, subject.copyKey);
      const Icon = ICON_BY_KIND[subject.icon];

      return {
        ...subject,
        label: copy.label,
        focus: copy.focus,
        Icon,
        tint: TINTS[index % TINTS.length],
      };
    });

    return sortCatalogueSubjects(mapped, locale);
  }, [subjects, tCatalog, locale]);

  const ranked = useMemo(() => searchCatalogue(cards, debouncedQuery), [cards, debouncedQuery]);

  const visible = ranked.hits
    .map((hit) => hit.subject)
    .filter((subject) => group === "all" || (group === "core" ? subject.isCore : !subject.isCore));

  const excludedByFilter = ranked.hits.length > 0 && visible.length === 0 && group !== "all";

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedQuery(query), 150);
    return () => window.clearTimeout(timeout);
  }, [query]);

  useEffect(() => {
    const timeout = window.setTimeout(() => setAnnouncedCount(visible.length), 160);
    return () => window.clearTimeout(timeout);
  }, [visible.length, debouncedQuery, group]);

  useEffect(() => {
    if (skipFilterMotion.current) {
      skipFilterMotion.current = false;
      return;
    }

    setFilterMotion(true);
    const timeout = window.setTimeout(() => setFilterMotion(false), 220);
    return () => window.clearTimeout(timeout);
  }, [group, debouncedQuery]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const nextQuery = debouncedQuery.trim();

      if (nextQuery) {
        params.set("q", nextQuery);
      } else {
        params.delete("q");
      }

      if (group === "all") {
        params.delete("group");
      } else {
        params.set("group", group);
      }

      const next = params.toString();
      const current = window.location.search.replace(/^\?/, "");

      if (next !== current) {
        router.replace(next ? `${pathname}?${next}` : pathname, { scroll: false });
      }
    }, 150);

    return () => window.clearTimeout(timeout);
  }, [debouncedQuery, group, pathname, router]);

  useLayoutEffect(() => {
    function measure() {
      const root = filtersRef.current;
      const active = root?.querySelector<HTMLElement>('[aria-pressed="true"]');

      if (!root || !active) {
        return;
      }

      setThumb({
        left: active.offsetLeft,
        top: active.offsetTop,
        width: active.offsetWidth,
        height: active.offsetHeight,
      });
    }

    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [group, tFinder]);

  useEffect(() => {
    const dialog = dialogRef.current;

    if (!dialog) {
      return;
    }

    if (overview && !dialog.open) {
      dialog.showModal();
      return;
    }

    if (!overview && dialog.open) {
      dialog.close();
    }
  }, [overview]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [debouncedQuery, group]);

  useEffect(() => {
    const root = scrollRef.current;

    if (!root) {
      setHasMoreBelow(false);
      return;
    }

    function syncOverflow() {
      const node = scrollRef.current;

      if (!node) {
        setHasMoreBelow(false);
        return;
      }

      setHasMoreBelow(node.scrollHeight - node.scrollTop - node.clientHeight > 12);
    }

    syncOverflow();
    root.addEventListener("scroll", syncOverflow, { passive: true });
    window.addEventListener("resize", syncOverflow);
    return () => {
      root.removeEventListener("scroll", syncOverflow);
      window.removeEventListener("resize", syncOverflow);
    };
  }, [visible.length, debouncedQuery, group]);

  useLayoutEffect(() => {
    const root = scrollRef.current;
    const cards = root ? [...root.querySelectorAll<HTMLElement>("[data-card]")] : [];

    if (!root || cards.length === 0 || catalogueReduced || revealSettledRef.current) {
      setRevealMode("settled");
      cards.forEach((card) => card.setAttribute("data-revealed", "true"));
      return;
    }

    setRevealMode("enter");

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.setAttribute("data-revealed", "true");
            observer.unobserve(entry.target);
          }
        }
      },
      { root, threshold: 0.08, rootMargin: "0px 0px -4% 0px" },
    );

    cards.forEach((card) => observer.observe(card));

    const settle = window.setTimeout(() => {
      revealSettledRef.current = true;
      setRevealMode("settled");
    }, 850);

    return () => {
      observer.disconnect();
      window.clearTimeout(settle);
    };
  }, [visible, catalogueReduced]);

  function commitParams(nextQuery: string, nextGroup: SubjectGroupFilter) {
    const params = new URLSearchParams(window.location.search);

    if (nextQuery.trim()) {
      params.set("q", nextQuery.trim());
    } else {
      params.delete("q");
    }

    if (nextGroup === "all") {
      params.delete("group");
    } else {
      params.set("group", nextGroup);
    }

    router.replace(params.toString() ? `${pathname}?${params.toString()}` : pathname, { scroll: false });
  }

  function setGroup(next: SubjectGroupFilter) {
    setGroupState(next);
    commitParams(query, next);
  }

  function clearSearch() {
    setQuery("");
    setDebouncedQuery("");
    commitParams("", group);
    inputRef.current?.focus();
  }

  function resetAll() {
    setQuery("");
    setDebouncedQuery("");
    setGroupState("all");
    const params = new URLSearchParams(window.location.search);
    params.delete("q");
    params.delete("group");
    router.replace(params.toString() ? `${pathname}?${params.toString()}` : pathname, { scroll: false });
    inputRef.current?.focus();
  }

  function searchAllSubjects() {
    setGroup("all");
    inputRef.current?.focus();
  }

  function applySuggestion(name: string) {
    setQuery(name);
    setDebouncedQuery(name);
    inputRef.current?.focus();
  }

  function closeOverview() {
    dialogRef.current?.close();
  }

  const filters = [
    { id: "all" as const, label: tFinder("all") },
    { id: "core" as const, label: tFinder("core") },
    { id: "elective" as const, label: tFinder("elective") },
  ];
  const destinationHref = signedInHref ?? authRoutes.register;
  const destinationLabel = signedInHref ? tOverview("signedInCta") : tOverview("guestCta");
  const destinationLead = signedInHref ? tOverview("signedInLead") : tOverview("guestLead");
  const showClear = query.trim().length > 0;
  const emptyCatalogue = subjects.length === 0;
  const emptySearch = !emptyCatalogue && !excludedByFilter && visible.length === 0;

  return (
    <>
      <div
        ref={finderRef as RefObject<HTMLDivElement>}
        className={cn(styles.explorer, motionClass(finderEntered, finderLive, finderReduced))}
      >
        <div className={cn(styles.inner, styles.explorerInner)}>
          <div className={styles.panel}>
            <div className={styles.panelInner}>
              <div className={styles.searchField}>
                <label className={styles.searchLabel} htmlFor={searchId}>
                  {tFinder("label")}
                </label>
                <div className={styles.searchWrap}>
                  <Search className={styles.searchIcon} size={16} aria-hidden="true" />
                  <input
                    ref={inputRef}
                    id={searchId}
                    className={styles.searchInput}
                    type="text"
                    value={query}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={tFinder("placeholder")}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </div>
              </div>
              <div className={styles.filters}>
                <div ref={filtersRef} className={styles.filterList} role="group" aria-label={tFinder("filters")}>
                  <span
                    className={styles.filterThumb}
                    style={{ left: thumb.left, top: thumb.top, width: thumb.width, height: thumb.height }}
                    aria-hidden="true"
                  />
                  {filters.map((filter) => (
                    <button
                      key={filter.id}
                      type="button"
                      className={styles.filterButton}
                      aria-pressed={group === filter.id}
                      onClick={() => setGroup(filter.id)}
                    >
                      {filter.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className={styles.metaRow}>
                <p className={styles.context}>{tFinder("context")}</p>
                <p id={resultsId} className={styles.results} aria-live="polite" aria-atomic="true">
                  {tFinder("results", { count: announcedCount ?? visible.length })}
                </p>
                {showClear ? (
                  <button type="button" className={styles.searchClear} onClick={clearSearch} aria-label={tFinder("clearAria")}>
                    <X size={13} aria-hidden="true" />
                    {tFinder("clear")}
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </div>

      <section
        ref={catalogueRef as RefObject<HTMLElement>}
        className={cn(styles.catalogue, motionClass(catalogueEntered, catalogueLive, catalogueReduced))}
        aria-describedby={resultsId}
      >
        <SectionDecor variant="subjects" />
        <div className={styles.inner}>
          {emptyCatalogue ? (
            <div className={styles.empty}>
              <h2 className={styles.emptyTitle}>{tCatalogue("emptyCatalogueTitle")}</h2>
              <p className={styles.emptyBody}>{tCatalogue("emptyCatalogueBody")}</p>
            </div>
          ) : excludedByFilter ? (
            <div className={styles.empty}>
              <h2 className={styles.emptyTitle}>{tCatalogue("filterExcludedTitle")}</h2>
              <p className={styles.emptyBody}>{tCatalogue("filterExcludedBody")}</p>
              <div className={styles.emptyAction}>
                <Button type="button" variant="brand" shape="pill" onClick={searchAllSubjects}>
                  {tFinder("searchAll")}
                </Button>
              </div>
            </div>
          ) : emptySearch ? (
            <div className={styles.empty}>
              <h2 className={styles.emptyTitle}>{tCatalogue("emptySearchTitle")}</h2>
              <p className={styles.emptyBody}>{tCatalogue("emptySearchBody")}</p>
              {ranked.suggestion ? (
                <div className={styles.emptyAction}>
                  <Button type="button" variant="brand" shape="pill" onClick={() => applySuggestion(ranked.suggestion!)}>
                    {tFinder("suggestion", { name: ranked.suggestion })}
                  </Button>
                </div>
              ) : null}
              <div className={styles.emptyAction}>
                <Button type="button" variant="brandOutline" shape="pill" onClick={resetAll}>
                  {tCatalogue("reset")}
                </Button>
              </div>
            </div>
          ) : (
            <>
              <p className={styles.scrollHint} hidden={!hasMoreBelow}>
                {tFinder("scrollHint")}
              </p>
              <div className={styles.scrollerWrap} data-more={hasMoreBelow ? "true" : "false"}>
                <div
                  ref={scrollRef}
                  className={styles.scroller}
                  tabIndex={0}
                  role="region"
                  aria-label={tFinder("scrollRegion")}
                  data-reveal={revealMode === "off" ? undefined : revealMode}
                >
                  <ul className={styles.grid}>
                    {visible.map((subject) => {
                      const Icon = subject.Icon;
                      const open = overview?.id === subject.id;

                      return (
                        <li key={subject.id}>
                          <article
                            data-card="true"
                            className={cn(styles.card, filterMotion && styles.cardFilter)}
                            onPointerEnter={trackCardPointer}
                            onPointerMove={trackCardPointer}
                            onPointerLeave={resetCardPointer}
                            onPointerCancel={resetCardPointer}
                          >
                            <span className={styles.cardHighlight} aria-hidden="true" />
                            <div className={styles.art}>
                              <span className={cn(styles.iconWrap, subject.tint)} aria-hidden="true">
                                <Icon size={22} />
                              </span>
                              <span className={cn(styles.badge, subject.isCore ? styles.badgeCore : styles.badgeElective)}>
                                {subject.isCore ? tCatalogue("core") : tCatalogue("elective")}
                              </span>
                            </div>
                            <div className={styles.cardBody}>
                              <h2 className={styles.cardName}>{subject.label}</h2>
                              <p className={styles.cardFocus}>{subject.focus}</p>
                            </div>
                            <button
                              type="button"
                              className={styles.cardCta}
                              aria-haspopup="dialog"
                              aria-expanded={open}
                              onClick={() => setOverview(subject)}
                            >
                              {tCatalogue("explore")}
                              <ArrowRight className={styles.cardCtaIcon} size={14} aria-hidden="true" />
                            </button>
                          </article>
                        </li>
                      );
                    })}
                  </ul>
                </div>
                <div className={styles.scrollerFade} aria-hidden="true" />
              </div>
            </>
          )}
        </div>
      </section>

      <dialog
        ref={dialogRef}
        className={styles.overview}
        aria-labelledby={overviewTitleId}
        onClose={() => setOverview(null)}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            event.currentTarget.close();
          }
        }}
      >
        {overview ? (
          <div className={styles.overviewPanel}>
            <div className={styles.overviewTop}>
              <span className={cn(styles.badge, overview.isCore ? styles.badgeCore : styles.badgeElective)}>
                {overview.isCore ? tCatalogue("core") : tCatalogue("elective")}
              </span>
              <button type="button" className={styles.overviewClose} onClick={closeOverview}>
                {tOverview("close")}
              </button>
            </div>
            <h2 id={overviewTitleId} className={styles.overviewTitle}>
              {overview.label}
            </h2>
            <p className={styles.overviewFocus}>{overview.focus}</p>
            <p className={styles.overviewLead}>{destinationLead}</p>
            <div className={styles.overviewActions}>
              <Button href={destinationHref} variant="brand" shape="pill">
                {destinationLabel}
                <ArrowRight aria-hidden="true" size={16} />
              </Button>
            </div>
          </div>
        ) : null}
      </dialog>
    </>
  );
}

function SubjectsClose() {
  const t = useTranslations("public.subjects.close");

  return (
    <section className={styles.close} aria-labelledby="subjects-close-heading">
      <SectionDecor variant="close" />
      <RevealOnView className={cn(styles.inner, styles.closeInner)}>
        <div>
          <h2 id="subjects-close-heading" className={styles.closeHeading}>
            {t("title")}
          </h2>
          <p className={styles.closeLede}>{t("lede")}</p>
        </div>
        <Button href={publicRoutes.howItWorks} variant="brandLight" shape="pill" className={styles.closeCta}>
          {t("cta")}
          <ArrowRight aria-hidden="true" size={17} className={styles.closeCtaIcon} />
        </Button>
      </RevealOnView>
    </section>
  );
}
