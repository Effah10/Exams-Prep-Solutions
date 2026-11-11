"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

import { ConfirmDialog } from "@/components/admin/content/exam-paper-ui";
import { Button } from "@/components/ui/button";
import styles from "@/components/admin/tutor/tutor-source.module.css";

/**
 * Fixture only: Completed-tab dismiss/clear confirmations without server auth.
 * Covers styled dialog, Cancel/Dismiss, Escape, and “Approved” status (not “Staged draft”).
 */
export function TutorBulkDismissFixture() {
  const t = useTranslations("admin.tutorSources");
  const [open, setOpen] = useState<"dismiss" | "clearCompleted" | "clearSelected" | "unsaved" | null>(null);

  return (
    <div className={styles.page}>
      <h1>Completed import confirmations</h1>
      <p className={styles.note}>{t("bulkImport.completedHelp")}</p>
      <div className={styles.tableWrap}>
        <table>
          <thead>
            <tr>
              <th>{t("bulkImport.columns.file")}</th>
              <th>{t("bulkImport.columns.status")}</th>
              <th>{t("bulkImport.columns.flags")}</th>
              <th>{t("bulkImport.columns.open")}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <div>LM History Section 1</div>
                <div>LM-History_Section-1.pdf</div>
              </td>
              <td>{t("bulkImport.badges.approved")}</td>
              <td>
                <span className={styles.badge} data-status="approved">
                  {t("bulkImport.badges.approved")}
                </span>
              </td>
              <td>
                <button type="button" className={styles.linkButton} onClick={() => setOpen("dismiss")}>
                  {t("bulkImport.dismiss")}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div className={styles.actions}>
        <Button type="button" variant="secondary" onClick={() => setOpen("clearCompleted")}>
          {t("bulkImport.clearCompleted")}
        </Button>
        <Button type="button" variant="secondary" onClick={() => setOpen("clearSelected")}>
          {t("bulkImport.clearSelectedFinished")}
        </Button>
        <Button type="button" variant="secondary" onClick={() => setOpen("unsaved")}>
          Unsaved clear warning
        </Button>
      </div>
      <ConfirmDialog
        open={open !== null}
        title={
          open === "clearCompleted"
            ? t("bulkImport.clearCompletedTitle")
            : open === "clearSelected"
              ? t("bulkImport.clearSelectedTitle")
              : t("bulkImport.dismissTitle")
        }
        description={
          open === "unsaved"
            ? t("bulkImport.unsavedClearWarning")
            : t("bulkImport.dismissBody", { count: open === "dismiss" ? 1 : 3 })
        }
        cancelLabel={t("cancel")}
        confirmLabel={t("bulkImport.dismiss")}
        onCancel={() => setOpen(null)}
        onConfirm={() => setOpen(null)}
      />
    </div>
  );
}
