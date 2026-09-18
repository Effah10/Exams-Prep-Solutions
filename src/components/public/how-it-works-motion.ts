"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

type SectionMotion = {
  ref: RefObject<HTMLElement | null>;
  reduced: boolean;
  entered: boolean;
  live: boolean;
};

type UseSectionMotionOptions = {
  eager?: boolean;
};

/**
 * One observer per section. `entered` fires once for entrance sequences.
 * `live` stays true only while the section is on screen and the tab is visible,
 * so ambient motion can pause without replaying the entrance.
 *
 * Content stays visible unless an entrance is actually starting. A tall section
 * must not wait for 22% visibility, and a missed observer must not leave the
 * page blank.
 */
export function useSectionMotion(options: UseSectionMotionOptions = {}): SectionMotion {
  const { eager = false } = options;
  const ref = useRef<HTMLElement | null>(null);
  const onScreenRef = useRef(false);
  const enteredRef = useRef(false);
  const [reduced, setReduced] = useState(false);
  const [entered, setEntered] = useState(false);
  const [live, setLive] = useState(false);

  useLayoutEffect(() => {
    const node = ref.current;

    if (!node) {
      return;
    }

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setReduced(reduce);

    if (reduce) {
      enteredRef.current = true;
      setEntered(true);
      setLive(false);
      return;
    }

    const rect = node.getBoundingClientRect();
    const inView = rect.bottom > 0 && rect.top < window.innerHeight;

    if (eager || inView) {
      markEntered(node);
    }
  }, [eager]);

  useEffect(() => {
    const node = ref.current;

    if (!node) {
      return;
    }

    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

    const sync = () => {
      const reduce = motionQuery.matches;
      setReduced(reduce);

      if (reduce) {
        enteredRef.current = true;
        setEntered(true);
        setLive(false);
        return;
      }

      if ((onScreenRef.current || eager) && !enteredRef.current) {
        markEntered(node);
      }

      setLive(onScreenRef.current && !document.hidden);
    };

    const observer = new IntersectionObserver(
      ([entry]) => {
        onScreenRef.current = entry.isIntersecting;
        sync();
      },
      { threshold: 0, rootMargin: "80px 0px" },
    );

    observer.observe(node);
    motionQuery.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    sync();

    const failsafe = window.setTimeout(() => {
      if (!enteredRef.current) {
        markEntered(node);
      }
    }, 120);

    return () => {
      observer.disconnect();
      motionQuery.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
      window.clearTimeout(failsafe);
    };
  }, [eager]);

  function markEntered(node: HTMLElement) {
    enteredRef.current = true;
    node.dataset.motionReady = "true";
    setEntered(true);
  }

  return { ref, reduced, entered, live };
}
