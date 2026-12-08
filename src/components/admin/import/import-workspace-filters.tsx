"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useTransition, type ReactNode } from "react";
import { Filter, Search, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { ImportWorkspaceSelectButton } from "./import-workspace-selection";
import styles from "./import.module.css";

export function ImportWorkspaceFilters({
  path, destination, search, archived, chips, children,
}: {
  path: string;
  destination: string | null;
  search: string;
  archived: boolean;
  chips: { key: string; label: string }[];
  children: ReactNode;
}) {
  const router = useRouter();
  const t = useTranslations("admin.import");
  const form = useRef<HTMLFormElement>(null);
  const filters = useRef<HTMLDetailsElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    function restore() {
      if (timer.current) clearTimeout(timer.current);
      const params = new URLSearchParams(location.search);
      for (const field of Array.from(form.current?.elements ?? [])) {
        if ((field instanceof HTMLInputElement || field instanceof HTMLSelectElement) && field.name) {
          if (field instanceof HTMLInputElement && field.type === "radio") {
            field.checked = field.value === (params.get(field.name) ?? "");
            continue;
          }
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

  function navigate(clear?: string) {
    if (timer.current) clearTimeout(timer.current);
    if (!form.current) return;
    const values = new FormData(form.current);
    const params = new URLSearchParams();
    for (const [key, value] of values) {
      if (typeof value === "string" && value.trim() && (!clear || key === "size" || (clear !== "all" && key !== clear))) {
        params.set(key, value.trim());
      }
    }
    if (clear) {
      for (const field of Array.from(form.current.elements)) {
        if ((field instanceof HTMLInputElement || field instanceof HTMLSelectElement) && field.name !== "size"
          && (clear === "all" || field.name === clear)) {
          if (field instanceof HTMLInputElement && field.type === "radio") {
            field.checked = field.value === "";
            continue;
          }
          field.value = "";
        }
      }
    }
    if (destination) params.set("paper", destination);
    const href = params.size ? `${path}?${params}` : path;
    startTransition(() => router.push(href, { scroll: false }));
  }

  return (
    <form id="import-workspace-filters" ref={form} action={path} aria-label={t("workspaceFilters")} aria-busy={pending} className={styles.centreFilterForm}
      onSubmit={(event) => { event.preventDefault(); navigate(); }}
      onChange={(event) => {
        if (timer.current) clearTimeout(timer.current);
        if (event.target instanceof HTMLInputElement && event.target.name === "q") timer.current = setTimeout(navigate, 300);
        else navigate();
      }}
    >
      {pending ? <div className={styles.workspaceLoading} role="progressbar" aria-label={t("workspaceLoading")} /> : null}
      <div className={styles.centreToolbar}>
        <label className={styles.centreSearch}>
          <Search size={19} aria-hidden="true" />
          <input name="q" aria-label={t("workspaceSearch")} placeholder={t("workspaceSearch")} defaultValue={search} maxLength={160} />
        </label>
        <div className={styles.centreTools}>
          <fieldset className={styles.centreSwitch} aria-label={t("archivedFilter")}>
            <label><input name="archived" type="radio" value="" defaultChecked={!archived} /><span>{t("centreActive")}</span></label>
            <label><input name="archived" type="radio" value="1" defaultChecked={archived} /><span>{t("centreArchived")}</span></label>
          </fieldset>
          <details ref={filters} className={styles.centrePopover} onKeyDown={(event) => {
            if (event.key === "Escape" && filters.current?.open) {
              event.preventDefault();
              filters.current.open = false;
              filters.current.querySelector("summary")?.focus();
            }
          }}>
            <summary><Filter size={16} aria-hidden="true" />{t("centreFilters")}</summary>
            <div className={styles.centreFilterPanel}>
              {children}
              <button type="button" onClick={() => {
                if (!filters.current) return;
                filters.current.open = false;
                filters.current.querySelector("summary")?.focus();
              }}>{t("centreDone")}</button>
            </div>
          </details>
          <ImportWorkspaceSelectButton />
        </div>
      </div>
      {chips.length || archived || search ? (
        <div className={styles.centreChips}>
          {chips.map((chip) => (
            <button key={chip.key} type="button" aria-label={t("centreRemoveFilter", { filter: chip.label })} onClick={() => navigate(chip.key)}>
              {chip.label}<X size={14} aria-hidden="true" />
            </button>
          ))}
          <button type="button" onClick={() => navigate("all")}>{t("centreClearAll")}</button>
        </div>
      ) : null}
    </form>
  );
}

export function ImportWorkspaceDisplay({ size, label }: { size: number; label: string }) {
  return <label className={styles.centreDisplay}>{label}
    <select name="size" form="import-workspace-filters" defaultValue={size === 5 ? "" : size} onChange={(event) => event.currentTarget.form?.requestSubmit()}>
      <option value="">5</option><option>10</option><option>20</option>
    </select>
  </label>;
}
