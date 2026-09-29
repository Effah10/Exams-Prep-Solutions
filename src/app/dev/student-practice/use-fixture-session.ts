"use client";

import { useMemo, useSyncExternalStore } from "react";

import type { PracticeSessionPayload } from "@/lib/student/practice/types";

const noopSubscribe = () => () => {};

/** Reads a dev fixture session from sessionStorage; `undefined` until hydrated so server and client HTML match. */
export function useFixtureSession(attemptId: string | null): PracticeSessionPayload | null | undefined {
  const raw = useSyncExternalStore(
    noopSubscribe,
    () => (attemptId ? sessionStorage.getItem(`eps-fixture-practice:${attemptId}`) : null),
    () => undefined,
  );
  return useMemo(() => (raw === undefined ? undefined : raw ? (JSON.parse(raw) as PracticeSessionPayload) : null), [raw]);
}
