"use client";

import { holdNavigationProgress, releaseNavigationProgress } from "@/components/feedback/navigation-hold";

const STUCK_MS = 8_000;

/**
 * Top-loader hold for catalogue filter navigations (router.push / replace).
 * Ignores a repeated click on the same pending href; a different choice
 * replaces the hold immediately so the latest selection wins.
 */
export function createFilterNavigationProgress(prefix: string) {
  let pendingHref: string | null = null;
  let stuckTimer: number | null = null;
  let requestId = 0;

  function clearStuck() {
    if (stuckTimer != null) {
      window.clearTimeout(stuckTimer);
      stuckTimer = null;
    }
  }

  function releaseCurrent() {
    if (!pendingHref) return;
    releaseNavigationProgress(`${prefix}:${pendingHref}`);
    pendingHref = null;
    clearStuck();
  }

  function begin(href: string): { accepted: boolean; requestId: number } {
    if (pendingHref === href) {
      return { accepted: false, requestId };
    }
    if (pendingHref) {
      releaseNavigationProgress(`${prefix}:${pendingHref}`);
    }
    pendingHref = href;
    const id = ++requestId;
    holdNavigationProgress(`${prefix}:${href}`);
    clearStuck();
    stuckTimer = window.setTimeout(() => {
      if (pendingHref === href) releaseCurrent();
    }, STUCK_MS);
    return { accepted: true, requestId: id };
  }

  function isCurrent(id: number) {
    return id === requestId;
  }

  function completeIfMatched(currentHref: string) {
    if (pendingHref && pendingHref === currentHref) {
      releaseCurrent();
    }
  }

  function dispose() {
    releaseCurrent();
  }

  return { begin, isCurrent, completeIfMatched, dispose, get pendingHref() { return pendingHref; } };
}
