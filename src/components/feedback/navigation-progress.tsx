"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { subscribeNavigationHold } from "@/components/feedback/navigation-hold";

const STUCK_MS = 8_000;

/** Indeterminate bar for an in-app route change. It hides when the new route is ready, fails, or stalls. */
export function NavigationProgress() {
  const pathname = usePathname();
  const search = useSearchParams();
  const [pendingPath, setPendingPath] = useState<string | null>(null);
  const [contentHold, setContentHold] = useState(false);
  const here = `${pathname}?${search.toString()}`;
  const routePending = pendingPath !== null && pendingPath !== here;
  const active = routePending || contentHold;

  useEffect(() => subscribeNavigationHold(setContentHold), []);

  useEffect(() => {
    if (!active) return undefined;
    // Route-change stalls clear the URL pending marker. Content holds are owned by the destination screen.
    if (!routePending) return undefined;
    const timer = window.setTimeout(() => setPendingPath(null), STUCK_MS);
    return () => window.clearTimeout(timer);
  }, [active, routePending, pendingPath]);

  useEffect(() => {
    const clear = () => setPendingPath(null);
    window.addEventListener("popstate", clear);
    return () => window.removeEventListener("popstate", clear);
  }, []);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest("a");
      if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download") || anchor.getAttribute("rel")?.includes("external")) return;
      const href = anchor.getAttribute("href");
      if (!href || href.startsWith("#")) return;
      let url: URL;
      try {
        url = new URL(href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return;
      const next = `${url.pathname}?${url.searchParams.toString()}`;
      const current = `${window.location.pathname}?${new URLSearchParams(window.location.search).toString()}`;
      if (next === current) return;
      setPendingPath(next);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  if (!active) return null;
  return <div className="navigation-progress" role="progressbar" aria-label="Loading" />;
}
