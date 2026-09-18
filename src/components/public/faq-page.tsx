"use client";

import {
  BookOpenText,
  Bot,
  Check,
  CircleHelp,
  LifeBuoy,
  MessageCircleQuestion,
  Search,
  Sparkles,
  UserPlus,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import {
  Children,
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";

import { useSectionMotion } from "@/components/public/how-it-works-motion";
import { PublicClose } from "@/components/public/public-close";
import { SectionDecor } from "@/components/public/section-decor";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatGhs } from "@/i18n/display";
import { MONTHLY_PLAN, TRIAL_DAYS, TRIAL_PLAN, WEEKLY_PLAN, YEARLY_PLAN } from "@/lib/billing/plans";
import { authRoutes, publicRoutes } from "@/lib/constants/routes";
import {
  FAQ_FILTER_IDS,
  FAQ_ITEMS,
  faqAnchorId,
  mapPublishedFaqCategory,
  parseFaqHash,
  type FaqCopyKey,
  type FaqFilterId,
  type PublishedFaqRecord,
} from "@/lib/content/faq-content";
import { highlightMatches, searchFaqs, type FaqSearchRecord } from "@/lib/content/faq-search";
import { cn } from "@/utils/cn";

import styles from "@/components/public/faq-page.module.css";

type FaqPageProps = {
  initialQuery?: string;
  initialCategory?: FaqFilterId;
  publishedFaqs?: PublishedFaqRecord[];
};

type FaqViewItem = FaqSearchRecord & {
  copyKey?: FaqCopyKey;
  published: boolean;
};

const CATEGORY_ICONS: Record<FaqFilterId, LucideIcon> = {
  all: CircleHelp,
  "getting-started": UserPlus,
  subjects: BookOpenText,
  plans: Wallet,
  ai: Bot,
  account: LifeBuoy,
};

function motionClass(entered: boolean, live: boolean, reduced: boolean) {
  return cn(entered && styles.motionEntered, live && styles.motionLive, reduced && styles.motionStatic);
}

function stripMarkup(value: string) {
  return value.replace(/<\/?[a-z]+>/gi, "");
}

export function FaqPage({
  initialQuery = "",
  initialCategory = "all",
  publishedFaqs = [],
}: FaqPageProps) {
  return (
    <>
      <FaqHero />
      <FaqExplorer
        initialQuery={initialQuery}
        initialCategory={initialCategory}
        publishedFaqs={publishedFaqs}
      />
      <FaqSupport />
    </>
  );
}

function FaqHero() {
  const t = useTranslations("public.faq.hero");
  const { ref, entered, live, reduced } = useSectionMotion({ eager: true });

  return (
    <section
      ref={ref as RefObject<HTMLElement>}
      className={cn(styles.hero, motionClass(entered, live, reduced))}
      aria-labelledby="faq-hero-heading"
    >
      <SectionDecor variant="faqHero" />
      <div className={cn(styles.inner, styles.heroInner)}>
        <div>
          <span className={cn(styles.eyebrow, styles.heroEyebrow, styles.heroCopy, styles.delay0)}>
            <Sparkles aria-hidden="true" size={14} />
            {t("eyebrow")}
          </span>
          <h1 id="faq-hero-heading" className={cn(styles.heading, styles.heroHeading, styles.heroCopy, styles.delay1)}>
            {t("title")}
          </h1>
          <p className={cn(styles.lede, styles.heroLede, styles.heroCopy, styles.delay2)}>{t("lede")}</p>
        </div>
        <FaqIllustration label={t("illustrationLabel")} />
      </div>
      <svg className={styles.heroWave} viewBox="0 0 1440 48" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 22C180 44 360 4 540 16C720 28 900 46 1080 28C1260 10 1350 6 1440 18V48H0Z" fill="currentColor" />
      </svg>
    </section>
  );
}

function FaqIllustration({ label }: { label: string }) {
  return (
    <div className={cn(styles.visual, styles.heroArt)} role="img" aria-label={label}>
      <span className={styles.visualGlow} />
      <div className={styles.heroFloat}>
        <div className={styles.stack} aria-hidden="true">
          <span className={styles.cardBook}>
            <BookOpenText className={styles.cardGlyph} strokeWidth={1.8} />
          </span>
          <span className={styles.cardBubble}>
            <MessageCircleQuestion className={styles.cardGlyph} strokeWidth={1.8} />
          </span>
          <span className={styles.cardCheck}>
            <Check size={18} strokeWidth={3} />
          </span>
        </div>
      </div>
    </div>
  );
}

function FaqExplorer({
  initialQuery = "",
  initialCategory = "all",
  publishedFaqs = [],
}: FaqPageProps) {
  const t = useTranslations("public.faq");
  const locale = useLocale();
  const pathname = usePathname();
  const router = useRouter();
  const searchId = useId();
  const { ref, entered, live, reduced } = useSectionMotion({ eager: true });
  const [query, setQuery] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery);
  const [category, setCategory] = useState<FaqFilterId>(initialCategory);
  const [openIds, setOpenIds] = useState<string[]>([]);
  const [announcedCount, setAnnouncedCount] = useState<number | null>(null);
  const [hasMoreBelow, setHasMoreBelow] = useState(false);
  const pendingHashRef = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const items = useMemo(() => {
    const editorial: FaqViewItem[] = FAQ_ITEMS.map((item) => {
      const question = t(`items.${item.copyKey}.q`);
      const answer = stripMarkup(String(t.raw(`items.${item.copyKey}.a`)));
      const searchTerms = String(t.raw(`items.${item.copyKey}.search`))
        .split(",")
        .map((term) => term.trim())
        .filter(Boolean);

      return {
        id: item.id,
        category: item.category,
        copyKey: item.copyKey,
        question,
        answer,
        keywords: [...item.aliases, ...searchTerms],
        published: false,
      };
    });

    const seen = new Set(editorial.map((item) => stripMarkup(item.question).toLowerCase()));
    const extras: FaqViewItem[] = [];

    for (const row of publishedFaqs ?? []) {
      const question = row.question.trim();

      if (!question || seen.has(question.toLowerCase())) {
        continue;
      }

      seen.add(question.toLowerCase());
      extras.push({
        id: `published-${row.id}`,
        category: mapPublishedFaqCategory(row.category),
        question,
        answer: row.answer,
        keywords: row.category ? [row.category] : [],
        published: true,
      });
    }

    return [...editorial, ...extras];
  }, [publishedFaqs, t]);

  const ranked = useMemo(
    () => searchFaqs(items, debouncedQuery, category),
    [items, debouncedQuery, category],
  );
  const visible = ranked.map((hit) => hit.item);

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedQuery(query), 150);
    return () => window.clearTimeout(timeout);
  }, [query]);

  useEffect(() => {
    const timeout = window.setTimeout(() => setAnnouncedCount(visible.length), 160);
    return () => window.clearTimeout(timeout);
  }, [visible.length, debouncedQuery, category]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const nextQuery = debouncedQuery.trim();

      if (nextQuery) {
        params.set("q", nextQuery);
      } else {
        params.delete("q");
      }

      if (category === "all") {
        params.delete("category");
      } else {
        params.set("category", category);
      }

      const next = params.toString();
      const current = window.location.search.replace(/^\?/, "");

      if (next !== current) {
        const hash = window.location.hash;
        router.replace(`${pathname}${next ? `?${next}` : ""}${hash}`, { scroll: false });
      }
    }, 150);

    return () => window.clearTimeout(timeout);
  }, [category, debouncedQuery, pathname, router]);

  useEffect(() => {
    const applyHash = () => {
      const id = parseFaqHash(window.location.hash);
      const match = items.find((item) => item.id === id);

      if (!match) {
        return;
      }

      window.setTimeout(() => {
        setOpenIds((current) => (current.includes(match.id) ? current : [...current, match.id]));
        setCategory((current) => (current === "all" || current === match.category ? current : match.category));

        const node = document.getElementById(faqAnchorId(match.id));
        const scroller = scrollRef.current;

        if (node && scroller?.contains(node)) {
          const nextTop =
            scroller.scrollTop + node.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 8;
          scroller.scrollTo({ top: Math.max(0, nextTop) });
        }

        const headerBottom = document.querySelector("header")?.getBoundingClientRect().bottom ?? 88;
        const target = (scroller && node && scroller.contains(node) ? scroller : node)?.getBoundingClientRect();

        if (target && target.top < headerBottom + 12) {
          window.scrollBy({ top: target.top - headerBottom - 12 });
        }
      }, 0);
    };

    applyHash();
    window.addEventListener("hashchange", applyHash);
    return () => window.removeEventListener("hashchange", applyHash);
  }, [items]);

  useEffect(() => {
    const hash = pendingHashRef.current;

    if (hash === null) {
      return;
    }

    pendingHashRef.current = null;
    const nextUrl = `${pathname}${window.location.search}${hash}`;
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;

    if (nextUrl !== currentUrl) {
      window.history.replaceState(null, "", nextUrl);
    }
  }, [openIds, pathname]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [debouncedQuery, category]);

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
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(syncOverflow);
    observer?.observe(root);

    const inner = root.firstElementChild;
    if (inner instanceof HTMLElement) {
      observer?.observe(inner);
    }

    return () => {
      root.removeEventListener("scroll", syncOverflow);
      window.removeEventListener("resize", syncOverflow);
      observer?.disconnect();
    };
  }, [visible.length, debouncedQuery, category, openIds]);

  const applySearch = (value: string) => {
    setQuery(value);
    setDebouncedQuery(value.trim());
  };

  const clearFilters = () => {
    applySearch("");
    setCategory("all");
  };

  const toggleOpen = (id: string) => {
    const willOpen = !openIds.includes(id);
    pendingHashRef.current = willOpen ? `#${faqAnchorId(id)}` : "";
    setOpenIds((current) =>
      willOpen ? (current.includes(id) ? current : [...current, id]) : current.filter((item) => item !== id),
    );
  };

  const countLabel = t("search.results", { count: announcedCount ?? visible.length });

  return (
    <>
      <div className={cn(styles.dock, motionClass(entered, live, reduced))}>
        <div className={styles.dockInner}>
          <form
            className={styles.searchPanel}
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              applySearch(query);
            }}
          >
            <label className={styles.searchLabel} htmlFor={searchId}>
              {t("search.label")}
            </label>
            <div className={styles.searchForm}>
              <div className={styles.searchField}>
                <Search className={styles.searchIcon} size={18} aria-hidden="true" />
                <Input
                  id={searchId}
                  className={styles.searchInput}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t("search.placeholder")}
                  autoComplete="off"
                  enterKeyHint="search"
                />
              </div>
              <Button type="submit" variant="brand" shape="pill" className={styles.searchSubmit}>
                {t("search.submit")}
              </Button>
            </div>
            <p className={styles.searchMeta} aria-hidden="true">
              {countLabel}
            </p>
            <p className={styles.live} aria-live="polite">
              {t("search.announce", { count: announcedCount ?? visible.length })}
            </p>
          </form>
        </div>
      </div>

      <section
        ref={ref as RefObject<HTMLElement>}
        className={styles.answers}
        aria-labelledby="faq-answers-heading"
      >
        <div className={cn(styles.inner, styles.answersInner)}>
          <h2 id="faq-answers-heading" className="sr-only">
            {t("answersTitle")}
          </h2>
          <nav className={styles.filters} aria-label={t("categories.label")}>
            {FAQ_FILTER_IDS.map((id) => {
              const Icon = CATEGORY_ICONS[id];

              return (
                <button
                  key={id}
                  type="button"
                  className={styles.filter}
                  aria-pressed={category === id}
                  onClick={() => setCategory(id)}
                >
                  <span className={styles.filterIcon}>
                    <Icon size={15} aria-hidden="true" />
                  </span>
                  {t(`categories.${id}`)}
                </button>
              );
            })}
          </nav>

          {visible.length === 0 ? (
            <div className={styles.empty}>
              <h3 className={styles.emptyTitle}>{t("empty.title")}</h3>
              <p className={styles.emptyBody}>{t("empty.body")}</p>
              <div className={styles.emptyActions}>
                <Button type="button" variant="brand" shape="pill" onClick={clearFilters}>
                  {t("empty.clear")}
                </Button>
                <Button href={publicRoutes.contact} variant="brandOutline" shape="pill">
                  {t("empty.contact")}
                </Button>
              </div>
            </div>
          ) : (
            <div className={styles.results}>
              <p className={styles.scrollHint} hidden={!hasMoreBelow}>
                {t("search.scrollHint")}
              </p>
              <div className={styles.scrollerWrap} data-more={hasMoreBelow ? "true" : "false"}>
                <div
                  ref={scrollRef}
                  className={styles.scroller}
                  tabIndex={0}
                  role="region"
                  aria-label={t("search.scrollRegion")}
                >
                  <div key={`${debouncedQuery}::${category}`} className={styles.list}>
                    {visible.map((item) => (
                      <FaqAccordionItem
                        key={item.id}
                        item={item}
                        open={openIds.includes(item.id)}
                        query={debouncedQuery}
                        locale={locale}
                        onToggle={() => toggleOpen(item.id)}
                      />
                    ))}
                  </div>
                </div>
                <div className={styles.scrollerFade} aria-hidden="true" />
              </div>
            </div>
          )}
        </div>
      </section>
    </>
  );
}

function FaqAccordionItem({
  item,
  open,
  query,
  locale,
  onToggle,
}: {
  item: FaqViewItem;
  open: boolean;
  query: string;
  locale: string;
  onToggle: () => void;
}) {
  const t = useTranslations("public.faq");
  const panelId = useId();
  const Icon = CATEGORY_ICONS[item.category];
  const questionParts = highlightMatches(item.question, query);

  return (
    <article className={cn(styles.item, open && styles.itemOpen)} id={faqAnchorId(item.id)}>
      <h3>
        <button
          type="button"
          className={styles.toggle}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
        >
          <Icon className={styles.itemIcon} size={18} aria-hidden="true" />
          <span>
            {questionParts.map((part, index) =>
              part.match ? (
                <mark key={`${part.text}-${index}`} className={styles.mark}>
                  {part.text}
                </mark>
              ) : (
                <span key={`${part.text}-${index}`}>{part.text}</span>
              ),
            )}
          </span>
          <span className={styles.plus} aria-hidden="true">
            <span className={styles.plusBar} />
            <span className={cn(styles.plusBar, styles.plusV)} />
          </span>
        </button>
      </h3>
      <div className={cn(styles.fold, open && styles.foldOpen)}>
        <div className={styles.foldInner}>
          <div id={panelId} className={styles.answer} inert={!open} aria-hidden={!open}>
            {item.copyKey ? (
              <FaqRichAnswer copyKey={item.copyKey} query={query} locale={locale} />
            ) : (
              <HighlightedText text={item.answer} query={query} />
            )}
            {item.published ? <p>{t("publishedNote")}</p> : null}
          </div>
        </div>
      </div>
    </article>
  );
}

function FaqRichAnswer({ copyKey, query, locale }: { copyKey: FaqCopyKey; query: string; locale: string }) {
  const t = useTranslations("public.faq");
  const values = {
    trialDays: TRIAL_DAYS,
    weekly: formatGhs(WEEKLY_PLAN.price, locale),
    monthly: formatGhs(MONTHLY_PLAN.price, locale),
    yearly: formatGhs(YEARLY_PLAN.price, locale),
    trialAi: TRIAL_PLAN.aiDailyLimit,
    weeklyAi: WEEKLY_PLAN.aiDailyLimit,
    monthlyAi: MONTHLY_PLAN.aiDailyLimit,
    yearlyAi: YEARLY_PLAN.aiDailyLimit,
  };

  const rich = t.rich(`items.${copyKey}.a`, {
    ...values,
    register: (chunks) => <Link href={authRoutes.register}>{chunks}</Link>,
    how: (chunks) => <Link href={publicRoutes.howItWorks}>{chunks}</Link>,
    subjects: (chunks) => <Link href={publicRoutes.subjects}>{chunks}</Link>,
    pricing: (chunks) => <Link href={publicRoutes.pricing}>{chunks}</Link>,
    contact: (chunks) => <Link href={publicRoutes.contact}>{chunks}</Link>,
    reset: (chunks) => <Link href={authRoutes.forgotPassword}>{chunks}</Link>,
  });

  return <HighlightedRich text={rich} query={query} />;
}

function HighlightedText({ text, query }: { text: string; query: string }) {
  const parts = highlightMatches(text, query);

  return (
    <p>
      {parts.map((part, index) =>
        part.match ? (
          <mark key={`${part.text}-${index}`} className={styles.mark}>
            {part.text}
          </mark>
        ) : (
          <span key={`${part.text}-${index}`}>{part.text}</span>
        ),
      )}
    </p>
  );
}

function HighlightedRich({ text, query }: { text: ReactNode; query: string }) {
  return <p>{highlightNode(text, query)}</p>;
}

function highlightNode(node: ReactNode, query: string): ReactNode {
  if (typeof node === "string" || typeof node === "number") {
    const parts = highlightMatches(String(node), query);

    if (parts.length === 1 && !parts[0].match) {
      return node;
    }

    return parts.map((part, index) =>
      part.match ? (
        <mark key={`${part.text}-${index}`} className={styles.mark}>
          {part.text}
        </mark>
      ) : (
        <span key={`${part.text}-${index}`}>{part.text}</span>
      ),
    );
  }

  if (Array.isArray(node)) {
    return Children.map(node, (child) => highlightNode(child, query));
  }

  if (isValidElement<{ children?: ReactNode }>(node) && node.props.children != null) {
    return cloneElement(node, undefined, highlightNode(node.props.children, query));
  }

  return node;
}

function FaqSupport() {
  const t = useTranslations("public.faq.support");

  return (
    <PublicClose
      headingId="faq-support-heading"
      heading={t("title")}
      description={t("lede")}
      icon={MessageCircleQuestion}
      primary={{ href: publicRoutes.contact, label: t("contact") }}
      secondary={{ href: publicRoutes.pricing, label: t("plans") }}
    />
  );
}
