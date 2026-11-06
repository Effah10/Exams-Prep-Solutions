"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import styles from "./tutor-tip.module.css";

const SHOW_DELAY_MS = 380;
const EDGE_GAP = 10;
const ANCHOR_GAP = 8;

type Side = "right" | "left" | "bottom" | "top";

type TutorTipProps = {
  label: string;
  children: ReactNode;
  /** Preferred placement relative to the anchor. */
  side?: Side;
  /** When set, the tip only opens if this element's text overflows. */
  truncateRef?: { current: HTMLElement | null };
  /** Allow the tip body to wrap (chat titles). */
  wrap?: boolean;
  /** Soft wrap width for long titles. */
  maxWidth?: number;
  /** Stretch the host to the full chat row width. */
  block?: boolean;
};

type TipCoords = { left: number; top: number; side: Side };

function isTruncated(el: HTMLElement | null | undefined) {
  if (!el) return false;
  return el.scrollWidth > el.clientWidth + 1;
}

function placeTip(
  anchor: DOMRect,
  tip: { width: number; height: number },
  preferred: Side,
  viewport: { width: number; height: number },
): TipCoords {
  const candidates: Side[] =
    preferred === "right"
      ? ["right", "left", "bottom", "top"]
      : preferred === "left"
        ? ["left", "right", "bottom", "top"]
        : preferred === "bottom"
          ? ["bottom", "top", "right", "left"]
          : ["top", "bottom", "right", "left"];

  for (const side of candidates) {
    let left = 0;
    let top = 0;
    if (side === "right") {
      left = anchor.right + ANCHOR_GAP;
      top = anchor.top + (anchor.height - tip.height) / 2;
    } else if (side === "left") {
      left = anchor.left - tip.width - ANCHOR_GAP;
      top = anchor.top + (anchor.height - tip.height) / 2;
    } else if (side === "bottom") {
      left = anchor.left + (anchor.width - tip.width) / 2;
      top = anchor.bottom + ANCHOR_GAP;
    } else {
      left = anchor.left + (anchor.width - tip.width) / 2;
      top = anchor.top - tip.height - ANCHOR_GAP;
    }

    const fitsX = left >= EDGE_GAP && left + tip.width <= viewport.width - EDGE_GAP;
    const fitsY = top >= EDGE_GAP && top + tip.height <= viewport.height - EDGE_GAP;
    if (fitsX && fitsY) {
      return { left, top, side };
    }
  }

  let left = preferred === "left" ? anchor.left - tip.width - ANCHOR_GAP : anchor.right + ANCHOR_GAP;
  let top = anchor.top + (anchor.height - tip.height) / 2;
  if (preferred === "bottom") {
    left = anchor.left + (anchor.width - tip.width) / 2;
    top = anchor.bottom + ANCHOR_GAP;
  } else if (preferred === "top") {
    left = anchor.left + (anchor.width - tip.width) / 2;
    top = anchor.top - tip.height - ANCHOR_GAP;
  }
  left = Math.min(Math.max(EDGE_GAP, left), Math.max(EDGE_GAP, viewport.width - tip.width - EDGE_GAP));
  top = Math.min(Math.max(EDGE_GAP, top), Math.max(EDGE_GAP, viewport.height - tip.height - EDGE_GAP));
  return { left, top, side: preferred };
}

/**
 * Lightweight EPS tooltip for the AI Tutor sidebar.
 * Matches the student portal hover-label look; supports delay, Escape, and edge flip.
 */
export function TutorTip({
  label,
  children,
  side = "right",
  truncateRef,
  wrap = false,
  maxWidth = 280,
  block = false,
}: TutorTipProps) {
  const tipId = useId();
  const hostRef = useRef<HTMLSpanElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<TipCoords | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const clearTimer = useCallback(() => {
    if (timerRef.current != null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const hide = useCallback(() => {
    clearTimer();
    setOpen(false);
    setCoords(null);
  }, [clearTimer]);

  const measureAndShow = useCallback(() => {
    const anchor = hostRef.current;
    if (!anchor || !label.trim()) return;
    if (truncateRef && !isTruncated(truncateRef.current)) return;

    setOpen(true);
  }, [label, truncateRef]);

  const scheduleShow = useCallback(() => {
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      measureAndShow();
    }, SHOW_DELAY_MS);
  }, [clearTimer, measureAndShow]);

  useEffect(
    () => () => {
      clearTimer();
    },
    [clearTimer],
  );

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        hide();
        (document.activeElement as HTMLElement | null)?.blur?.();
      }
    }
    function onScrollOrResize() {
      hide();
    }
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [hide, open]);

  useEffect(() => {
    if (!open || !hostRef.current) return;
    const anchor = hostRef.current.getBoundingClientRect();
    const tipEl = tipRef.current;
    const size = tipEl
      ? { width: tipEl.offsetWidth, height: tipEl.offsetHeight }
      : { width: wrap ? Math.min(maxWidth, 220) : 96, height: 32 };
    setCoords(placeTip(anchor, size, side, { width: window.innerWidth, height: window.innerHeight }));
  }, [open, side, label, wrap, maxWidth]);

  const portalHost =
    typeof document !== "undefined"
      ? (document.querySelector("[data-student-shell='true']") as HTMLElement | null) ?? document.body
      : null;

  function onPointerEnter() {
    if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
      scheduleShow();
    }
  }

  const tipNode =
    mounted && open && portalHost
      ? createPortal(
          <div
            id={tipId}
            ref={tipRef}
            role="tooltip"
            className={wrap ? `${styles.tip} ${styles.tipWrap}` : styles.tip}
            data-side={coords?.side ?? side}
            style={{
              left: coords?.left ?? -9999,
              top: coords?.top ?? -9999,
              maxWidth: wrap ? maxWidth : undefined,
              visibility: coords ? "visible" : "hidden",
            }}
          >
            {label}
          </div>,
          portalHost,
        )
      : null;

  return (
    <span
      ref={hostRef}
      className={block ? `${styles.host} ${styles.hostBlock}` : styles.host}
      onMouseEnter={onPointerEnter}
      onMouseLeave={hide}
      onFocusCapture={scheduleShow}
      onBlurCapture={(event) => {
        const next = event.relatedTarget as Node | null;
        if (next && hostRef.current?.contains(next)) return;
        hide();
      }}
    >
      {children}
      {tipNode}
    </span>
  );
}
