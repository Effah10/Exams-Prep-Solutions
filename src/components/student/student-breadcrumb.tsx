"use client";

import { createContext, useContext, useLayoutEffect } from "react";

export type StudentCrumb = { label: string; href?: string };

type CrumbSetter = (crumbs: StudentCrumb[] | null) => void;

export const StudentCrumbsContext = createContext<CrumbSetter>(() => {});

/**
 * Replaces the top bar's route-based title with a trail for pages that know more than their path,
 * such as the subject being practised. Renders nothing; the trail is cleared on unmount.
 */
export function StudentBreadcrumb({ items }: { items: StudentCrumb[] }) {
  const setCrumbs = useContext(StudentCrumbsContext);
  const key = JSON.stringify(items);

  useLayoutEffect(() => {
    setCrumbs(JSON.parse(key) as StudentCrumb[]);
    return () => setCrumbs(null);
  }, [key, setCrumbs]);

  return null;
}
