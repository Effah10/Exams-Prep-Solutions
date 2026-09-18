"use client";

import { useEffect, useRef, useState } from "react";

import styles from "@/components/public/section-decor.module.css";
import { cn } from "@/utils/cn";

/** Which arrangement of rings, dots and washes to lay out. */
export type SectionDecorVariant =
  | "hero"
  | "benefits"
  | "study"
  | "subjects"
  | "close"
  | "page"
  | "auth"
  | "howHero"
  | "howJourney"
  | "howAi"
  | "subjectsHero"
  | "pricingHero";

/**
 * Layer types each variant can use. Positions and sizes are resolved in CSS by
 * the variant class on the wrapper, so no two sections share an arrangement.
 */
const layersByVariant: Record<SectionDecorVariant, string[]> = {
  hero: ["washBlue", "washGreen", "ringLarge", "ringMedium", "ringSmall", "dotGold", "dotGreen"],
  benefits: ["washGreen", "ringLarge", "ringSmall", "dotGreen"],
  /* Kept to the right of the photograph, which is opaque and would hide it. */
  study: ["washBlue", "ringLarge", "dotGreen"],
  subjects: ["washBlue", "ringLarge", "ringMedium", "dotGold"],
  close: ["washGreen", "ringLarge", "ringSmall", "dotGold"],
  /* Restrained sets for content and form pages, where reading comes first. */
  page: ["washBlue", "ringLarge", "ringSmall"],
  auth: ["washBlue", "ringLarge"],
  howHero: ["washGreen", "ringLarge", "ringMedium", "ringSmall", "dotGold", "dotGreen"],
  howJourney: ["washBlue", "ringLarge", "ringSmall", "dotGold"],
  howAi: ["washGreen", "ringLarge", "ringSmall", "dotGold", "dotGreen"],
  subjectsHero: ["washGreen", "ringLarge", "ringSmall", "dotGold", "dotGreen"],
  pricingHero: ["washGreen", "ringLarge", "ringMedium", "ringSmall", "dotGold", "dotGreen"],
};

type SectionDecorProps = {
  variant?: SectionDecorVariant;
  className?: string;
};

/**
 * Decorative section background: large thin dashed rings clipped at the section
 * edges, smaller outlined rings, sparse green/gold dots and very soft colour
 * washes. Sits behind content, never interactive, never announced.
 *
 * Continuous animation is paused whenever the section is scrolled out of view or
 * the tab is hidden, so idle sections cost nothing. Reduced-motion users get the
 * same arrangement, held still.
 */
export function SectionDecor({ variant = "hero", className }: SectionDecorProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    const node = ref.current;

    if (!node) {
      return;
    }

    let onScreen = false;
    const sync = () => setRunning(onScreen && !document.hidden);

    const observer = new IntersectionObserver(
      ([entry]) => {
        onScreen = entry.isIntersecting;
        sync();
      },
      { rootMargin: "120px 0px" },
    );

    observer.observe(node);
    document.addEventListener("visibilitychange", sync);

    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  return (
    <div
      ref={ref}
      aria-hidden="true"
      className={cn(styles.root, styles[variant], !running && styles.paused, className)}
    >
      {layersByVariant[variant].map((layer) => (
        <span key={layer} className={styles[layer]} />
      ))}
    </div>
  );
}
