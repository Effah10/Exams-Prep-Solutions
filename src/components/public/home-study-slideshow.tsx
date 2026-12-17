"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import styles from "@/components/public/home-page.module.css";
import { cn } from "@/utils/cn";

const HOLD_MS = 3000;
const TRANSITION_MS = 900;
const LOAD_WAIT_MS = 8000;
const IMAGE_SIZES =
  "(min-width: 1280px) 592px, (min-width: 1024px) 45vw, calc(100vw - 2.5rem)";

type Slide = {
  src: string;
  altKey: "slide1" | "slide2" | "slide3";
  objectPosition: string;
};

/**
 * Filenames in public/images are misleading. These paths were checked against
 * the actual photographs, in the requested sequence.
 */
const SLIDES: Slide[] = [
  {
    src: "/images/students-studying.png",
    altKey: "slide1",
    objectPosition: "center 40%",
  },
  {
    src: "/images/African students studying together laptop.jpg",
    altKey: "slide2",
    objectPosition: "center 58%",
  },
  {
    src: "/images/African student studying smartphone.png",
    altKey: "slide3",
    objectPosition: "center 45%",
  },
];

function stepToWorking(from: number, direction: 1 | -1, failed: ReadonlySet<string>) {
  const count = SLIDES.length;

  for (let offset = 1; offset <= count; offset += 1) {
    const index = (from + direction * offset + count) % count;

    if (!failed.has(SLIDES[index].src)) {
      return index;
    }
  }

  return from;
}

export function HomeStudySlideshow() {
  const t = useTranslations("home.study");
  const rootRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef(0);
  const incomingRef = useRef<number | null>(null);
  const reducedRef = useRef(false);
  const failedRef = useRef<ReadonlySet<string>>(new Set());
  const fadeTimerRef = useRef<number | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const generationRef = useRef(0);
  const activeRef = useRef(false);
  const loadedRef = useRef(new Set<string>());
  const waitersRef = useRef(new Map<string, Array<(ok: boolean) => void>>());
  const waitTimeoutsRef = useRef(new Map<string, number>());

  const [currentIndex, setCurrentIndex] = useState(0);
  const [incomingIndex, setIncomingIndex] = useState<number | null>(null);
  const [inView, setInView] = useState(false);
  const [tabVisible, setTabVisible] = useState(true);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [failedSrcs, setFailedSrcs] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    currentRef.current = currentIndex;
    incomingRef.current = incomingIndex;
    reducedRef.current = reducedMotion;
    failedRef.current = failedSrcs;
  }, [currentIndex, failedSrcs, incomingIndex, reducedMotion]);

  const workingCount = SLIDES.length - failedSrcs.size;
  const canAutoplay =
    inView && tabVisible && !reducedMotion && workingCount > 1 && incomingIndex === null;

  const notifyLoad = useCallback((src: string, ok: boolean) => {
    if (!activeRef.current) return;

    if (ok) {
      loadedRef.current.add(src);
    } else {
      if (!failedRef.current.has(src)) {
        const next = new Set(failedRef.current);
        next.add(src);
        failedRef.current = next;
        setFailedSrcs(next);
      }

      if (SLIDES[currentRef.current]?.src === src) {
        const fallback = stepToWorking(currentRef.current, 1, failedRef.current);

        if (fallback !== currentRef.current) {
          setIncomingIndex(null);
          incomingRef.current = null;
          setCurrentIndex(fallback);
          currentRef.current = fallback;
        }
      }
    }

    const waiters = waitersRef.current.get(src);

    if (waiters) {
      waiters.forEach((resolve) => resolve(ok));
      waitersRef.current.delete(src);
    }

    const timeoutId = waitTimeoutsRef.current.get(src);

    if (timeoutId !== undefined) {
      window.clearTimeout(timeoutId);
      waitTimeoutsRef.current.delete(src);
    }
  }, []);

  const waitForSlide = useCallback((index: number) => {
    const src = SLIDES[index].src;

    if (loadedRef.current.has(src)) {
      return Promise.resolve(true);
    }

    if (failedRef.current.has(src)) {
      return Promise.resolve(false);
    }

    return new Promise<boolean>((resolve) => {
      const list = waitersRef.current.get(src) ?? [];
      list.push(resolve);
      waitersRef.current.set(src, list);

      if (waitTimeoutsRef.current.has(src)) {
        return;
      }

      const timeoutId = window.setTimeout(() => {
        waitTimeoutsRef.current.delete(src);

        const pending = waitersRef.current.get(src);

        if (!pending) {
          return;
        }

        waitersRef.current.delete(src);
        pending.forEach((waiter) => waiter(loadedRef.current.has(src)));
      }, LOAD_WAIT_MS);

      waitTimeoutsRef.current.set(src, timeoutId);
    });
  }, []);

  const goTo = useCallback(
    async (requested: number) => {
      let target = failedRef.current.has(SLIDES[requested].src)
        ? stepToWorking(requested, 1, failedRef.current)
        : requested;

      if (target === currentRef.current && incomingRef.current === null) {
        return;
      }

      const generation = generationRef.current + 1;
      generationRef.current = generation;

      if (fadeTimerRef.current !== null) {
        window.clearTimeout(fadeTimerRef.current);
        fadeTimerRef.current = null;
      }

      if (reducedRef.current) {
        return;
      }

      for (let attempt = 0; attempt < SLIDES.length; attempt += 1) {
        const ready = await waitForSlide(target);

        if (generation !== generationRef.current) {
          return;
        }

        if (ready) {
          break;
        }

        if (!failedRef.current.has(SLIDES[target].src)) {
          return;
        }

        const fallback = stepToWorking(target, 1, failedRef.current);

        if (fallback === target) {
          return;
        }

        target = fallback;
      }

      if (target === currentRef.current) {
        setIncomingIndex(null);
        incomingRef.current = null;
        return;
      }

      setIncomingIndex(target);
      incomingRef.current = target;

      fadeTimerRef.current = window.setTimeout(() => {
        if (generation !== generationRef.current) {
          return;
        }

        setCurrentIndex(target);
        currentRef.current = target;
        setIncomingIndex(null);
        incomingRef.current = null;
        fadeTimerRef.current = null;
      }, TRANSITION_MS);
    },
    [waitForSlide],
  );

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncMotion = () => {
      reducedRef.current = media.matches;
      setReducedMotion(media.matches);

      if (media.matches) {
        generationRef.current += 1;
        setIncomingIndex(null);
        incomingRef.current = null;

        const firstWorking = SLIDES.findIndex((slide) => !failedRef.current.has(slide.src));
        const index = firstWorking === -1 ? 0 : firstWorking;
        setCurrentIndex(index);
        currentRef.current = index;
      }
    };

    syncMotion();
    media.addEventListener("change", syncMotion);

    return () => media.removeEventListener("change", syncMotion);
  }, []);

  useEffect(() => {
    const node = rootRef.current;

    if (!node) {
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (activeRef.current && entry) setInView(entry.isIntersecting);
      },
      { threshold: 0.35 },
    );

    observer.observe(node);

    const onVisibility = () => {
      setTabVisible(document.visibilityState === "visible");
    };

    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  useEffect(() => {
    if (!canAutoplay) {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }

      return;
    }

    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      void goTo(stepToWorking(currentRef.current, 1, failedRef.current));
    }, HOLD_MS);

    return () => {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
    };
  }, [canAutoplay, currentIndex, failedSrcs, goTo]);

  useLayoutEffect(() => {
    activeRef.current = true;
    const fadeTimer = fadeTimerRef;
    const holdTimer = holdTimerRef;
    const waitTimeouts = waitTimeoutsRef.current;
    const waiters = waitersRef.current;

    return () => {
      activeRef.current = false;
      generationRef.current += 1;
      if (fadeTimer.current !== null) {
        window.clearTimeout(fadeTimer.current);
        fadeTimer.current = null;
      }

      if (holdTimer.current !== null) {
        window.clearTimeout(holdTimer.current);
        holdTimer.current = null;
      }

      waitTimeouts.forEach((timeoutId) => window.clearTimeout(timeoutId));
      waitTimeouts.clear();
      waiters.forEach((pending) => pending.forEach((resolve) => resolve(false)));
      waiters.clear();
    };
  }, []);

  const pauseZoom = !canAutoplay && incomingIndex === null;

  return (
    <div
      ref={rootRef}
      className={cn(styles.studySlideshow, pauseZoom && styles.studySlideshowPaused)}
    >
      <div className={styles.studyPhoto}>
        <span className={styles.studyShape} aria-hidden="true" />
        <div className={styles.studyImageWrap}>
          <div className={styles.studySlides}>
            {SLIDES.map((slide, index) => {
              const isCurrent = index === currentIndex;
              const isIncoming = index === incomingIndex;
              const isLeaving = isCurrent && incomingIndex !== null;
              const isOn = isCurrent || isIncoming;
              const failedSlide = failedSrcs.has(slide.src);

              return (
                <div
                  key={slide.src}
                  className={cn(
                    styles.studySlide,
                    isCurrent && styles.studySlideCurrent,
                    isIncoming && styles.studySlideIncoming,
                    isLeaving && styles.studySlideLeaving,
                    isOn && styles.studySlideOn,
                  )}
                  aria-hidden={!isCurrent}
                >
                  {!failedSlide ? (
                    <Image
                      src={slide.src}
                      alt={isCurrent ? t(slide.altKey) : ""}
                      fill
                      sizes={IMAGE_SIZES}
                      loading={inView ? "eager" : "lazy"}
                      decoding="async"
                      draggable={false}
                      className={styles.studyImage}
                      style={{ objectPosition: slide.objectPosition }}
                      onLoad={() => notifyLoad(slide.src, true)}
                      onError={() => notifyLoad(slide.src, false)}
                    />
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
