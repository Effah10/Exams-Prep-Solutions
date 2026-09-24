import styles from "@/components/student/student-portal.module.css";

type StudentContentLoadingProps = {
  /** Optional labelled region for assistive tech. */
  label?: string;
};

/**
 * In-content loading feedback for student portal navigations.
 * Keeps the shared shell (sidebar/topbar) visible — never a full-viewport splash.
 */
export function StudentContentLoading({ label = "Loading" }: StudentContentLoadingProps) {
  return (
    <div className={styles.contentLoading} role="status" aria-live="polite" aria-label={label}>
      <div className={styles.contentLoadingBlock} style={{ width: "42%", height: "1.35rem" }} />
      <div className={styles.contentLoadingBlock} style={{ width: "68%", height: "0.85rem" }} />
      <div className={styles.contentLoadingGrid}>
        <div className={styles.contentLoadingCard} />
        <div className={styles.contentLoadingCard} />
        <div className={styles.contentLoadingCard} />
        <div className={styles.contentLoadingCard} />
      </div>
    </div>
  );
}
