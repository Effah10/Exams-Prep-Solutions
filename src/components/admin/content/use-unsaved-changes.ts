"use client";

import { useEffect, useRef } from "react";

const GUARD_KEY = "__epsUnsavedGuard";

const currentUrl = () => `${window.location.pathname}${window.location.search}`;
const onGuardEntry = () => Boolean((window.history.state as Record<string, unknown> | null)?.[GUARD_KEY]);

/**
 * Warns before leaving with unsaved edits:
 * - reload, tab close and external navigation: the browser's own prompt (`beforeunload`);
 * - in-app links: a confirmation, captured before the router handles the click;
 * - the browser Back button: a same-URL guard history entry is pushed while there are edits. Going
 *   Back lands on the entry beneath it; a capture-phase `popstate` listener runs before the App
 *   Router's own listener, stops it, and asks. Staying re-arms the guard; leaving steps back once more.
 *
 * The guard entry is left in place once edits are saved (removing it would race the save redirect);
 * a later Back through it is passed straight on, so it never needs a second press.
 */
export function useUnsavedChanges(dirty: boolean, message: string) {
  const dirtyRef = useRef(dirty);
  const messageRef = useRef(message);
  const guardUrl = useRef<string | null>(null);
  const leaving = useRef(false);

  useEffect(() => {
    dirtyRef.current = dirty;
    messageRef.current = message;
  });

  useEffect(() => {
    if (onGuardEntry()) guardUrl.current = currentUrl();

    const onPopState = (event: PopStateEvent) => {
      const state = event.state as Record<string, unknown> | null;
      if (!guardUrl.current || state?.[GUARD_KEY] || currentUrl() !== guardUrl.current) return;
      event.stopImmediatePropagation();
      if (dirtyRef.current && !window.confirm(messageRef.current)) {
        window.history.pushState({ [GUARD_KEY]: true }, "");
        return;
      }
      guardUrl.current = null;
      leaving.current = true;
      window.history.back();
    };

    window.addEventListener("popstate", onPopState, true);
    return () => window.removeEventListener("popstate", onPopState, true);
  }, []);

  useEffect(() => {
    if (!dirty) return;
    leaving.current = false;
    if (!onGuardEntry()) {
      window.history.pushState({ [GUARD_KEY]: true }, "");
    }
    guardUrl.current = currentUrl();

    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (leaving.current) return;
      event.preventDefault();
      event.returnValue = "";
    };

    const click = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.("a[href]");
      if (!(anchor instanceof HTMLAnchorElement) || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search && url.hash) return;
      if (!window.confirm(message)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", click, true);
    };
  }, [dirty, message]);
}
