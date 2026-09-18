"use client";

import { ArrowRight, type LucideIcon } from "lucide-react";
import { useEffect, useRef, type PointerEvent } from "react";

import { Button } from "@/components/ui/button";

import styles from "@/components/public/public-close.module.css";

export type PublicCloseAction = {
  href: string;
  label: string;
};

export type PublicCloseProps = {
  headingId: string;
  heading: string;
  description: string;
  icon: LucideIcon;
  primary: PublicCloseAction;
  secondary?: PublicCloseAction;
  eyebrow?: string;
};

export function PublicClose({
  headingId,
  heading,
  description,
  icon: Icon,
  primary,
  secondary,
  eyebrow,
}: PublicCloseProps) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const node = ref.current;

    if (!node) {
      return;
    }

    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

    const reveal = () => {
      node.dataset.motion = "entered";
    };

    const syncMotion = () => {
      if (motionQuery.matches) {
        node.dataset.motion = "static";
        return true;
      }

      return false;
    };

    if (syncMotion()) {
      const onChange = () => {
        syncMotion();
      };

      motionQuery.addEventListener("change", onChange);
      return () => motionQuery.removeEventListener("change", onChange);
    }

    node.dataset.motion = "pending";

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) {
          return;
        }

        reveal();
        observer.disconnect();
      },
      { threshold: 0.22, rootMargin: "0px 0px -6% 0px" },
    );

    observer.observe(node);

    const onChange = () => {
      if (syncMotion()) {
        observer.disconnect();
      }
    };

    motionQuery.addEventListener("change", onChange);

    return () => {
      observer.disconnect();
      motionQuery.removeEventListener("change", onChange);
    };
  }, []);

  const trackPointer = (event: PointerEvent<HTMLElement>) => {
    if (event.pointerType !== "mouse") {
      return;
    }

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }

    const node = event.currentTarget;
    const rect = node.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
    const y = ((event.clientY - rect.top) / Math.max(rect.height, 1)) * 2 - 1;

    node.style.setProperty("--px", x.toFixed(3));
    node.style.setProperty("--py", y.toFixed(3));
  };

  const resetPointer = (event: PointerEvent<HTMLElement>) => {
    event.currentTarget.style.setProperty("--px", "0");
    event.currentTarget.style.setProperty("--py", "0");
  };

  return (
    <section
      ref={ref}
      className={styles.section}
      aria-labelledby={headingId}
      onPointerMove={trackPointer}
      onPointerLeave={resetPointer}
    >
      <LiveRings className={styles.bandRings} />
      <div className={styles.inner}>
        <div className={styles.divider} aria-hidden="true">
          <span className={styles.dividerLine} />
        </div>
        <div className={styles.panel}>
          <LiveRings className={styles.panelRings} />
          <div className={styles.copy}>
            <span className={styles.iconWrap}>
              <Icon aria-hidden="true" size={24} strokeWidth={1.75} />
            </span>
            <div className={styles.text}>
              {eyebrow ? <p className={styles.eyebrow}>{eyebrow}</p> : null}
              <h2 id={headingId} className={styles.heading}>
                {heading}
              </h2>
              <p className={styles.description}>{description}</p>
            </div>
          </div>
          <div className={styles.actions}>
            <Button href={primary.href} variant="brandLight" shape="pill" className={styles.primary}>
              {primary.label}
              <ArrowRight aria-hidden="true" size={18} strokeWidth={2} className={styles.arrow} />
            </Button>
            {secondary ? (
              <Button href={secondary.href} variant="onDark" shape="pill" className={styles.secondary}>
                {secondary.label}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}

function LiveRings({ className }: { className: string }) {
  return (
    <div className={className} aria-hidden="true">
      <svg className={styles.ringA} viewBox="0 0 200 200">
        <circle cx="100" cy="100" r="88" pathLength="100" />
      </svg>
      <svg className={styles.ringB} viewBox="0 0 200 200">
        <circle cx="100" cy="100" r="88" pathLength="100" />
      </svg>
      <svg className={styles.ringC} viewBox="0 0 200 200">
        <circle cx="100" cy="100" r="88" pathLength="100" />
      </svg>
    </div>
  );
}
