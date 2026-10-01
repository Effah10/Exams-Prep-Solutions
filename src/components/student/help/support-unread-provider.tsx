"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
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

/** Navigation, focus and visibility refreshes closer together than this are skipped. */
const AUTO_REFRESH_GAP_MS = 20_000;
const POLL_BASE_MS = 60_000;
const POLL_MAX_MS = 300_000;
const POLL_BACKOFF = 1.5;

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
 * The server-rendered count seeds the first paint, so nothing is fetched on mount.
 * Navigation, focus and visibility refreshes share one throttle and one in-flight request.
 * Background polling only runs while visible and backs off from 1 to 5 minutes.
 */
export function StudentSupportUnreadProvider({ initialCount, children }: ProviderProps) {
  const [count, setCount] = useState(initialCount);
  const pathname = usePathname();
  const lastFetchAt = useRef(0);
  const inFlight = useRef<Promise<number | null> | null>(null);
  const lastPath = useRef(pathname);

  const load = useCallback(async () => {
    if (!inFlight.current) {
      lastFetchAt.current = Date.now();
      inFlight.current = fetchUnreadCount().finally(() => {
        inFlight.current = null;
      });
    }
    const next = await inFlight.current;
    if (next !== null) {
      setCount(next);
    }
    return next;
  }, []);

  const refresh = useCallback(() => {
    void load();
  }, [load]);

  const autoRefresh = useEffectEvent(() => {
    if (Date.now() - lastFetchAt.current < AUTO_REFRESH_GAP_MS) {
      return;
    }
    void load();
  });

  useEffect(() => {
    if (pathname === lastPath.current) {
      return;
    }
    lastPath.current = pathname;
    autoRefresh();
  }, [pathname]);

  const loadForPoll = useEffectEvent(() => load());

  useEffect(() => {
    let delay = POLL_BASE_MS;
    let timer: number | undefined;
    let cancelled = false;
    lastFetchAt.current = Date.now();

    const schedule = () => {
      window.clearTimeout(timer);
      if (cancelled || document.visibilityState !== "visible") {
        return;
      }
      timer = window.setTimeout(async () => {
        const next = await loadForPoll();
        if (!cancelled) {
          delay = next !== null && next > 0 ? POLL_BASE_MS : Math.min(delay * POLL_BACKOFF, POLL_MAX_MS);
          schedule();
        }
      }, delay);
    };

    // `focus` and `visibilitychange` usually fire together on tab return; the shared throttle collapses them.
    const onReturn = () => {
      if (document.visibilityState !== "visible") {
        window.clearTimeout(timer);
        return;
      }
      delay = POLL_BASE_MS;
      autoRefresh();
      schedule();
    };

    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    schedule();

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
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
