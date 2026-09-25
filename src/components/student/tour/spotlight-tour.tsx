"use client";

import {
  BookOpenText,
  ChevronLeft,
  ChevronRight,
  LayoutDashboard,
  LifeBuoy,
  Moon,
  Sparkles,
  UserRound,
  X,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";

import styles from "@/components/student/tour/student-tour.module.css";
import {
  DASHBOARD_TOUR_STEPS,
  tourTargetSelector,
  type DashboardTourStepDef,
  type StudyActionKind,
} from "@/lib/student/tours/dashboard-tour";
import {
  clampSpotlightRect,
  computeTourCardLayout,
  expandRect,
  queryVisibleTourTarget,
  readTargetRect,
  scrollMarginsForStudentChrome,
  type Rect,
  type TourCardLayout,
} from "@/lib/student/tours/position";
import { cn } from "@/utils/cn";

const STEP_ICONS: Record<string, LucideIcon> = {
  studyAction: BookOpenText,
  subjects: LayoutDashboard,
  summary: Sparkles,
  activity: BookOpenText,
  themeLanguage: Moon,
  profileMenu: UserRound,
  help: LifeBuoy,
};

type SpotlightTourProps = {
  open: boolean;
  studyActionKind: StudyActionKind;
  onClose: (reason: "skip" | "close" | "escape" | "finish") => void;
  restoreFocusTo?: HTMLElement | null;
};

export function SpotlightTour({
  open,
  studyActionKind,
  onClose,
  restoreFocusTo,
}: SpotlightTourProps) {
  const t = useTranslations("student.tutorial");
  const tA11y = useTranslations("a11y");
  const titleId = useId();
  const descriptionId = useId();
  const cardRef = useRef<HTMLDivElement>(null);
  const previouslyFocused = useRef<HTMLElement | null>(null);
  const [steps, setSteps] = useState<DashboardTourStepDef[]>([]);
  const [index, setIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<Rect | null>(null);
  const [layout, setLayout] = useState<TourCardLayout | null>(null);

  const resolveVisibleSteps = useCallback(() => {
    return DASHBOARD_TOUR_STEPS.filter((step) =>
      Boolean(queryVisibleTourTarget(tourTargetSelector(step.target))),
    );
  }, []);

  const [sheetBottomPx, setSheetBottomPx] = useState(0);

  const measure = useCallback(
    (stepIndex: number) => {
      const visible = resolveVisibleSteps();
      setSteps(visible);

      if (visible.length === 0) {
        setTargetRect(null);
        setLayout(null);
        setSheetBottomPx(0);
        return;
      }

      const safeIndex = Math.min(stepIndex, visible.length - 1);
      const step = visible[safeIndex];
      if (!step) {
        return;
      }

      const el = queryVisibleTourTarget(tourTargetSelector(step.target));
      if (!(el instanceof HTMLElement)) {
        setTargetRect(null);
        setLayout(null);
        return;
      }

      const shell = document.querySelector<HTMLElement>("[data-student-shell='true']");
      const sidebarRem = getCssLengthPx(shell, "--student-sidebar-width");
      const topbarPx = getCssLengthPx(shell, "--student-topbar-height");
      const isDesktop = window.matchMedia("(min-width: 1024px)").matches;
      const bottomNavPx =
        getCssLengthPx(shell, "--student-bottom-nav-height") ||
        (isDesktop ? 0 : 60);
      const scrollMargin = scrollMarginsForStudentChrome(
        isDesktop ? sidebarRem : 0,
        topbarPx || 64,
        isDesktop ? 0 : bottomNavPx,
      );
      setSheetBottomPx(isDesktop ? 0 : bottomNavPx);

      el.scrollIntoView({
        block: "nearest",
        inline: "nearest",
        behavior: prefersReducedMotion() ? "auto" : "smooth",
      });

      const raw = clampSpotlightRect(
        readTargetRect(el),
        window.innerWidth,
        window.innerHeight,
      );
      const rect = expandRect(raw, 6);
      const cardBox = cardRef.current?.getBoundingClientRect();
      const nextLayout = computeTourCardLayout(rect, {
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        cardWidth: 360,
        cardHeight: cardBox?.height ?? 280,
        topChrome: scrollMargin.top,
        preferred: "bottom",
      });
      setTargetRect(rect);
      setLayout(nextLayout);
      if (safeIndex !== stepIndex) {
        setIndex(safeIndex);
      }
    },
    [resolveVisibleSteps],
  );

  useEffect(() => {
    if (!open) {
      return;
    }

    previouslyFocused.current =
      restoreFocusTo ??
      (document.activeElement instanceof HTMLElement ? document.activeElement : null);

    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => measure(index));
    };

    schedule();
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusFirst = () => {
      const focusable = cardRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      );
      focusable?.[0]?.focus();
    };
    const focusFrame = requestAnimationFrame(focusFirst);

    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose("escape");
      }
    };
    document.addEventListener("keydown", onKeyDown);

    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(focusFrame);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      previouslyFocused.current?.focus?.();
    };
  }, [open, index, measure, onClose, restoreFocusTo]);

  if (!open) {
    return null;
  }

  const total = steps.length;
  const current = steps[Math.min(index, Math.max(total - 1, 0))];
  const isLast = total > 0 && index >= total - 1;
  const isFirst = index <= 0;
  const Icon = current ? STEP_ICONS[current.id] ?? Sparkles : Sparkles;

  const title = current
    ? current.id === "studyAction" && studyActionKind === "resume"
      ? t("steps.studyActionResume.title")
      : t(`steps.${current.copyKey}.title`)
    : t("title");
  const body = current
    ? current.id === "studyAction" && studyActionKind === "resume"
      ? t("steps.studyActionResume.body")
      : t(`steps.${current.copyKey}.body`)
    : t("lede");

  const onCardKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab" || !cardRef.current) {
      return;
    }
    const focusable = [
      ...cardRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      ),
    ];
    if (focusable.length === 0) {
      return;
    }
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div className={styles.overlay} role="presentation">
      <div className={cn(styles.dim, !targetRect && styles.dimSolid)} aria-hidden="true" />
      {targetRect ? (
        <div
          className={styles.spotlight}
          style={{
            top: targetRect.top,
            left: targetRect.left,
            width: targetRect.width,
            height: targetRect.height,
          }}
          aria-hidden="true"
        />
      ) : null}

      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className={cn(styles.card, layout?.mode === "sheet" && styles.cardSheet)}
        style={
          layout?.mode === "anchored"
            ? { top: layout.top, left: layout.left }
            : layout?.mode === "sheet"
              ? { bottom: sheetBottomPx }
              : undefined
        }
        onKeyDown={onCardKeyDown}
      >
        {layout?.mode === "anchored" ? (
          <span
            className={cn(
              styles.pointer,
              layout.placement === "top" && styles.pointerTop,
              layout.placement === "bottom" && styles.pointerBottom,
              layout.placement === "left" && styles.pointerLeft,
              layout.placement === "right" && styles.pointerRight,
            )}
            style={
              layout.placement === "top" || layout.placement === "bottom"
                ? { left: layout.pointerOffset }
                : { top: layout.pointerOffset }
            }
            aria-hidden="true"
          />
        ) : null}

        <div className={styles.cardScroll}>
          <div className={styles.header}>
            <span className={styles.icon} aria-hidden="true">
              <Icon size={16} />
            </span>
            <p className={styles.stepCount}>
              {total > 0 ? t("stepOfShort", { current: index + 1, total }) : t("title")}
            </p>
            <button
              type="button"
              className={styles.close}
              aria-label={tA11y("closeDialog")}
              onClick={() => onClose("close")}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>

          <h2 id={titleId} className={styles.title}>
            {title}
          </h2>
          <p id={descriptionId} className={styles.body}>
            {body}
          </p>

          {total > 0 ? (
            <ul className={styles.progress} aria-hidden="true">
              {Array.from({ length: total }, (_, i) => (
                <li
                  key={i}
                  className={cn(styles.progressSeg, i <= index && styles.progressSegActive)}
                />
              ))}
            </ul>
          ) : null}

          <div className={styles.actions}>
            <button type="button" className={styles.skip} onClick={() => onClose("skip")}>
              {t("skipTour")}
            </button>
            <div className={styles.nav}>
              <button
                type="button"
                className={styles.button}
                disabled={isFirst || total === 0}
                onClick={() => setIndex((value) => Math.max(0, value - 1))}
              >
                <ChevronLeft size={16} aria-hidden="true" />
                {t("back")}
              </button>
              {isLast ? (
                <button
                  type="button"
                  className={cn(styles.button, styles.buttonPrimary)}
                  onClick={() => onClose("finish")}
                >
                  {t("finish")}
                </button>
              ) : (
                <button
                  type="button"
                  className={cn(styles.button, styles.buttonPrimary)}
                  disabled={total === 0}
                  onClick={() => setIndex((value) => Math.min(total - 1, value + 1))}
                >
                  {t("next")}
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function getCssLengthPx(el: HTMLElement | null, prop: string): number {
  if (!el) {
    return 0;
  }
  const raw = getComputedStyle(el).getPropertyValue(prop).trim();
  if (!raw) {
    return 0;
  }
  if (raw.endsWith("rem")) {
    const rem = Number.parseFloat(raw);
    const root = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    return rem * root;
  }
  if (raw.endsWith("px")) {
    return Number.parseFloat(raw) || 0;
  }
  return Number.parseFloat(raw) || 0;
}
