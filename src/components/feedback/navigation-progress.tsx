"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

/** Indeterminate bar for an in-app route change. It hides when the new route is ready. */
export function NavigationProgress() {
  const pathname = usePathname();
  const search = useSearchParams();
  const [pendingPath, setPendingPath] = useState<string | null>(null);
  const here = `${pathname}?${search.toString()}`;
  const active = pendingPath !== null && pendingPath !== here;

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest("a");
      if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
      const href = anchor.getAttribute("href");
      if (!href || href.startsWith("#")) return;
      const url = new URL(href, window.location.href);
      if (url.origin !== window.location.origin) return;
      const next = `${url.pathname}?${url.searchParams.toString()}`;
      if (next === `${window.location.pathname}?${window.location.search.replace(/^\?/, "")}`) return;
      setPendingPath(next);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  if (!active) return null;
  return <div className="navigation-progress" role="progressbar" aria-label="Loading" />;
}
