"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type RefObject,
} from "react";

type SectionMotion = {
  ref: RefObject<HTMLElement | null>;
  reduced: boolean;
  entered: boolean;
  live: boolean;
};

type UseSectionMotionOptions = {
  eager?: boolean;
};

type MotionSnapshot = {
  reduced: boolean;
  entered: boolean;
  live: boolean;
};

const SERVER_SNAPSHOT: MotionSnapshot = { reduced: false, entered: false, live: false };

/**
 * One observer per section. `entered` fires once for entrance sequences.
 * `live` stays true only while the section is on screen and the tab is visible,
 * so ambient motion can pause without replaying the entrance.
 *
 * Content stays visible unless an entrance is actually starting. A tall section
 * must not wait for 22% visibility, and a missed observer must not leave the
 * page blank.
 *
 * Motion flags live in an external snapshot so layout and observer callbacks
 * do not call React setState from an effect body.
 */
export function useSectionMotion(options: UseSectionMotionOptions = {}): SectionMotion {
  const { eager = false } = options;
  const ref = useRef<HTMLElement | null>(null);
  const onScreenRef = useRef(false);
  const enteredRef = useRef(false);
  const snapshotRef = useRef<MotionSnapshot>(SERVER_SNAPSHOT);
  const listenersRef = useRef(new Set<() => void>());

  const subscribe = useCallback((listener: () => void) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const getSnapshot = useCallback(() => snapshotRef.current, []);
  const getServerSnapshot = useCallback(() => SERVER_SNAPSHOT, []);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const publish = useCallback((next: MotionSnapshot) => {
    const current = snapshotRef.current;

    if (current.reduced === next.reduced && current.entered === next.entered && current.live === next.live) {
      return;
    }

    snapshotRef.current = next;
    listenersRef.current.forEach((listener) => listener());
  }, []);

  const markEntered = useCallback(
    (node: HTMLElement, reduced: boolean, live: boolean) => {
      enteredRef.current = true;
      node.dataset.motionReady = "true";
      publish({ reduced, entered: true, live });
    },
    [publish],
  );

  useLayoutEffect(() => {
    const node = ref.current;

    if (!node) {
      return;
    }

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const rect = node.getBoundingClientRect();
    const inView = rect.bottom > 0 && rect.top < window.innerHeight;

    if (reduce) {
      markEntered(node, true, false);
      return;
    }

    if (eager || inView) {
      markEntered(node, false, inView);
    }
  }, [eager, markEntered]);

  useEffect(() => {
    const node = ref.current;

    if (!node) {
      return;
    }

    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

    const sync = () => {
      const reduce = motionQuery.matches;
      const onScreen = onScreenRef.current;
      const live = onScreen && !document.hidden;

      if (reduce) {
        markEntered(node, true, false);
        return;
      }

      if ((onScreen || eager) && !enteredRef.current) {
        markEntered(node, false, live);
        return;
      }

      publish({
        reduced: false,
        entered: enteredRef.current,
        live: enteredRef.current ? live : false,
      });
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

    const failsafe = window.setTimeout(() => {
      if (!enteredRef.current) {
        markEntered(node, motionQuery.matches, onScreenRef.current && !document.hidden);
      }
    }, 120);

    return () => {
      observer.disconnect();
      motionQuery.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
      window.clearTimeout(failsafe);
    };
  }, [eager, markEntered, publish]);

  return {
    ref,
    reduced: snapshot.reduced,
    entered: snapshot.entered,
    live: snapshot.live,
  };
}
