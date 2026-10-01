"use client";

import { ChevronDown, Layers, Plus } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";

import c from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/content/question-bank.module.css";

export function QuestionBankCreateMenu({
  importHref,
  batchHref,
  objectiveHref,
  theoryHref,
}: {
  importHref: string;
  batchHref: string;
  objectiveHref: string;
  theoryHref: string;
}) {
  const t = useTranslations("admin.questionBank.createMenu");
  const id = useId();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  return (
    <div className={styles.createMenu} ref={rootRef}>
      <Link href={importHref} className={c.buttonSecondary}>
        {t("import")}
      </Link>
      <div className={styles.menuWrap}>
        <button
          type="button"
          className={c.button}
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((value) => !value)}
          onBlur={(event) => {
            if (!rootRef.current?.contains(event.relatedTarget as Node)) setOpen(false);
          }}
        >
          {t("addQuestion")} <ChevronDown aria-hidden="true" size={16} />
        </button>
        {open ? (
          <ul id={id} className={styles.menuList} role="menu">
            <li role="none">
              <Link href={objectiveHref} className={styles.menuItem} role="menuitem" onClick={() => setOpen(false)}>
                <Plus aria-hidden="true" size={16} /> {t("objective")}
              </Link>
            </li>
            <li role="none">
              <Link href={theoryHref} className={styles.menuItem} role="menuitem" onClick={() => setOpen(false)}>
                <Plus aria-hidden="true" size={16} /> {t("theory")}
              </Link>
            </li>
            <li role="none">
              <Link href={batchHref} className={styles.menuItem} role="menuitem" onClick={() => setOpen(false)}>
                <Layers aria-hidden="true" size={16} /> {t("multiple")}
              </Link>
            </li>
          </ul>
        ) : null}
      </div>
    </div>
  );
}
