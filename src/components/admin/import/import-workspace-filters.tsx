"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { createFilterNavigationProgress } from "@/components/feedback/filter-navigation-progress";
import styles from "./import.module.css";

export function ImportWorkspaceFilters({
  path, currentHref, label, children,
}: {
  path: string;
  currentHref: string;
  label: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const [progress] = useState(() => createFilterNavigationProgress("import-workspaces"));
  useEffect(() => progress.completeIfMatched(currentHref), [currentHref, progress]);
  useEffect(() => () => progress.dispose(), [progress]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const params = new URLSearchParams();
    for (const [key, value] of new FormData(event.currentTarget)) {
      if (typeof value === "string" && value.trim()) params.set(key, value.trim());
    }
    const href = params.size ? `${path}?${params}` : path;
    if (href !== currentHref && progress.begin(href).accepted) router.push(href);
  }

  return <form action={path} aria-label={label} className={styles.workspaceFilters} onSubmit={submit}>{children}</form>;
}
