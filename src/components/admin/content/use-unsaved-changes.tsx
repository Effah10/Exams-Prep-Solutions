"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { ConfirmDialog } from "@/components/admin/content/exam-paper-ui";

const GUARD_KEY = "__epsUnsavedGuard";

const currentUrl = () => `${window.location.pathname}${window.location.search}`;
const onGuardEntry = () => Boolean((window.history.state as Record<string, unknown> | null)?.[GUARD_KEY]);

type Leave = { kind: "link"; anchor: HTMLAnchorElement } | { kind: "back" };

/**
 * Warns before leaving with unsaved edits, and returns the confirmation dialog to render:
 * - reload, tab close and external navigation: the browser's own prompt (`beforeunload`), which
 *   pages cannot replace;
 * - in-app links: the click is held before the router sees it; leaving replays it on the same link;
 * - the browser Back button: a same-URL guard history entry is pushed while there are edits. Going
 *   Back lands on the entry beneath it; a capture-phase `popstate` listener runs before the App
 *   Router's own listener, stops it, and asks. Staying re-arms the guard; leaving steps back once more.
 *
 * The guard entry is left in place once edits are saved (removing it would race the save redirect);
 * a later Back through it is passed straight on, so it never needs a second press.
 */
export function useUnsavedChanges(
  dirty: boolean,
  message: string,
  labels?: { title?: string; stay?: string; discard?: string },
): ReactNode {
  const t = useTranslations("admin.questionBank.editor");
  const [leave, setLeave] = useState<Leave | null>(null);
  const dirtyRef = useRef(dirty);
  const guardUrl = useRef<string | null>(null);
  const leaving = useRef(false);
  const replaying = useRef(false);

  useEffect(() => {
    dirtyRef.current = dirty;
  });

  useEffect(() => {
    if (onGuardEntry()) guardUrl.current = currentUrl();

    const onPopState = (event: PopStateEvent) => {
      const state = event.state as Record<string, unknown> | null;
      if (!guardUrl.current || state?.[GUARD_KEY] || currentUrl() !== guardUrl.current) return;
      event.stopImmediatePropagation();
      if (dirtyRef.current) {
        setLeave({ kind: "back" });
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
      if (replaying.current) {
        replaying.current = false;
        return;
      }
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.("a[href]");
      if (!(anchor instanceof HTMLAnchorElement) || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search && url.hash) return;
      event.preventDefault();
      event.stopPropagation();
      setLeave({ kind: "link", anchor });
    };

    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", click, true);
    };
  }, [dirty]);

  const stay = () => {
    if (leave?.kind === "back") window.history.pushState({ [GUARD_KEY]: true }, "");
    setLeave(null);
  };

  const confirmLeave = () => {
    const target = leave;
    setLeave(null);
    if (!target) return;
    leaving.current = true;
    if (target.kind === "back") {
      guardUrl.current = null;
      window.history.back();
      return;
    }
    if (target.anchor.isConnected) {
      replaying.current = true;
      target.anchor.click();
      replaying.current = false;
    } else {
      window.location.assign(target.anchor.href);
    }
  };

  return (
    <ConfirmDialog
      open={leave !== null}
      title={labels?.title ?? t("leaveTitle")}
      description={message}
      cancelLabel={labels?.stay ?? t("leaveStay")}
      confirmLabel={labels?.discard ?? t("leaveConfirm")}
      tone="danger"
      onCancel={stay}
      onConfirm={confirmLeave}
      testId="unsaved-leave-dialog"
      confirmTestId="unsaved-leave-confirm"
    />
  );
}
