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

const StudentResultsUnreadContext = createContext<UnreadContextValue>({
  count: 0,
  refresh: () => {},
  setCount: () => {},
});

const AUTO_REFRESH_GAP_MS = 20_000;
const POLL_BASE_MS = 60_000;
const POLL_MAX_MS = 300_000;
const POLL_BACKOFF = 1.5;

async function fetchUnreadCount(): Promise<number | null> {
  try {
    const response = await fetch("/api/student/results-unread", {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) return null;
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

/** Shared unread released-result count for Progress nav (same viewed table as Recent results). */
export function StudentResultsUnreadProvider({ initialCount, children }: ProviderProps) {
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
    if (next !== null) setCount(next);
    return next;
  }, []);

  const refreshIfStale = useEffectEvent(() => {
    if (Date.now() - lastFetchAt.current < AUTO_REFRESH_GAP_MS) return;
    void load();
  });

  useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    refreshIfStale();
  }, [pathname]);

  useEffect(() => {
    let delay = POLL_BASE_MS;
    let timer = 0;
    const schedule = () => {
      window.clearTimeout(timer);
      if (document.visibilityState === "hidden") return;
      timer = window.setTimeout(async () => {
        const next = await load();
        delay = next === null ? Math.min(POLL_MAX_MS, delay * POLL_BACKOFF) : POLL_BASE_MS;
        schedule();
      }, delay);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") window.clearTimeout(timer);
      else {
        refreshIfStale();
        schedule();
      }
    };
    const onFocus = () => refreshIfStale();
    schedule();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
    };
  }, [load]);

  return (
    <StudentResultsUnreadContext.Provider value={{ count, refresh: () => void load(), setCount }}>
      {children}
    </StudentResultsUnreadContext.Provider>
  );
}

export function useStudentResultsUnread() {
  return useContext(StudentResultsUnreadContext);
}
