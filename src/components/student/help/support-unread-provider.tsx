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

async function fetchUnreadCount(): Promise<number> {
  try {
    const response = await fetch("/api/student/support-unread", {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) {
      return 0;
    }
    const payload = (await response.json()) as { count?: number };
    return typeof payload.count === "number" ? Math.max(0, Math.floor(payload.count)) : 0;
  } catch {
    return 0;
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

  const refresh = useCallback(() => {
    void fetchUnreadCount().then(setCount);
  }, []);

  const onPathChange = useEffectEvent(() => {
    void fetchUnreadCount().then(setCount);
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
          setCount(next);
          delay = next > 0 ? 30_000 : Math.min(delay * 1.5, 120_000);
          schedule();
        }
      }, delay);
    };

    const onFocus = () => {
      delay = 45_000;
      void fetchUnreadCount().then(setCount);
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
