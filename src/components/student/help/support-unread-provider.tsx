"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useState,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";

type UnreadContextValue = {
  count: number;
  refresh: () => void;
  setCount: (count: number) => void;
};

const StudentSupportUnreadContext = createContext<UnreadContextValue>({
  count: 0,
  refresh: () => {},
  setCount: () => {},
});

async function fetchUnreadCount(): Promise<number | null> {
  try {
    const response = await fetch("/api/student/support-unread", {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) {
      // Keep the last known count (e.g. SSR/fixture initial) on auth/network failure.
      return null;
    }
    const payload = (await response.json()) as { count?: number };
    return typeof payload.count === "number" ? Math.max(0, Math.floor(payload.count)) : null;
  } catch {
    return null;
  }
}

type ProviderProps = {
  initialCount: number;
  children: ReactNode;
};

/**
 * Single shared unread-ticket count for the student portal.
 * Refreshes on navigation, window focus, and successful read actions.
 * Modest visibility-aware polling with backoff — one subscription for the shell.
 */
export function StudentSupportUnreadProvider({ initialCount, children }: ProviderProps) {
  const [count, setCount] = useState(initialCount);
  const pathname = usePathname();

  const applyCount = useCallback((next: number | null) => {
    if (next !== null) {
      setCount(next);
    }
  }, []);

  const refresh = useCallback(() => {
    void fetchUnreadCount().then(applyCount);
  }, [applyCount]);

  const onPathChange = useEffectEvent(() => {
    void fetchUnreadCount().then(applyCount);
  });

  useEffect(() => {
    onPathChange();
  }, [pathname]);

  useEffect(() => {
    let delay = 45_000;
    let timer: number | undefined;
    let cancelled = false;

    const schedule = () => {
      window.clearTimeout(timer);
      if (cancelled || document.visibilityState !== "visible") {
        return;
      }
      timer = window.setTimeout(async () => {
        const next = await fetchUnreadCount();
        if (!cancelled) {
          applyCount(next);
          delay = next !== null && next > 0 ? 30_000 : Math.min(delay * 1.5, 120_000);
          schedule();
        }
      }, delay);
    };

    const onFocus = () => {
      delay = 45_000;
      void fetchUnreadCount().then(applyCount);
      schedule();
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        onFocus();
      } else {
        window.clearTimeout(timer);
      }
    };

    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    schedule();

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return (
    <StudentSupportUnreadContext.Provider value={{ count, refresh, setCount }}>
      {children}
    </StudentSupportUnreadContext.Provider>
  );
}

export function useStudentSupportUnread() {
  return useContext(StudentSupportUnreadContext);
}
