"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useTransition, type ReactNode } from "react";
import styles from "./import.module.css";

export function ImportWorkspaceFilters({
  path, destination, label, clearLabel, loadingLabel, children,
}: {
  path: string;
  destination: string | null;
  label: string;
  clearLabel: string;
  loadingLabel: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    function restore() {
      if (timer.current) clearTimeout(timer.current);
      const params = new URLSearchParams(location.search);
      for (const field of Array.from(form.current?.elements ?? [])) {
        if ((field instanceof HTMLInputElement || field instanceof HTMLSelectElement) && field.name) {
          field.value = params.get(field.name) ?? "";
        }
      }
    }
    window.addEventListener("popstate", restore);
    return () => {
      window.removeEventListener("popstate", restore);
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  function navigate(clear = false) {
    if (timer.current) clearTimeout(timer.current);
    if (!form.current) return;
    const values = new FormData(form.current);
    const params = new URLSearchParams();
    for (const [key, value] of values) {
      if (typeof value === "string" && value.trim() && (!clear || key === "size")) {
        params.set(key, value.trim());
      }
    }
    if (clear) {
      for (const field of Array.from(form.current.elements)) {
        if ((field instanceof HTMLInputElement || field instanceof HTMLSelectElement) && field.name !== "size") {
          field.value = "";
        }
      }
    }
    if (destination) params.set("paper", destination);
    const href = params.size ? `${path}?${params}` : path;
    startTransition(() => router.push(href, { scroll: false }));
  }

  return (
    <form ref={form} action={path} aria-label={label} aria-busy={pending} className={styles.workspaceFilters}
      onSubmit={(event) => { event.preventDefault(); navigate(); }}
      onChange={(event) => {
        if (timer.current) clearTimeout(timer.current);
        if (event.target instanceof HTMLInputElement) timer.current = setTimeout(navigate, 300);
        else navigate();
      }}
    >
      {pending ? <div className={styles.workspaceLoading} role="progressbar" aria-label={loadingLabel} /> : null}
      {children}
      <button type="button" onClick={() => navigate(true)}>{clearLabel}</button>
    </form>
  );
}
