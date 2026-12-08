"use client";

import { Plus, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import common from "@/components/admin/content/admin-content.module.css";
import dash from "@/components/admin/admin-dashboard.module.css";
import styles from "./import.module.css";

export function ImportCentreHeading({ title, description, newLabel, closeLabel, initialOpen, wizard }: {
  title: string;
  description: string;
  newLabel: string;
  closeLabel: string;
  initialOpen: boolean;
  wizard?: ReactNode;
}) {
  const [open, setOpen] = useState(initialOpen);
  return (
    <>
      <header className={styles.centreHeading}>
        <div>
          <h1 className={dash.dashTitle}>{title}</h1>
          <p className={dash.subtitle}>{description}</p>
        </div>
        {wizard ? (
          <button type="button" className={common.button} aria-expanded={open} aria-controls="import-centre-wizard"
            onClick={() => setOpen(!open)}>
            {open ? <X size={17} aria-hidden="true" /> : <Plus size={17} aria-hidden="true" />}
            {open ? closeLabel : newLabel}
          </button>
        ) : null}
      </header>
      {wizard ? <div id="import-centre-wizard" hidden={!open}>{wizard}</div> : null}
    </>
  );
}
