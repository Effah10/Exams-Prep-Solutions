import { notFound } from "next/navigation";

import styles from "@/components/admin/import/import.module.css";
import common from "@/components/admin/content/admin-content.module.css";

/** Local-only visual check for Mixed destination + simplified header. */
export default function MixedImportPreviewPage() {
  if (process.env.NODE_ENV === "production") notFound();

  return (
    <main style={{ padding: "1.5rem", maxWidth: 960, margin: "0 auto", fontFamily: "Georgia, serif" }}>
      <h1 style={{ fontSize: "1.1rem", marginBottom: "1rem" }}>Mixed import preview (local)</h1>

      <section className={styles.batchHeader} data-testid="preview-finished-summary" style={{ marginBottom: "1.5rem" }}>
        <div className={styles.batchTitle}>
          <h1>Government 1993.docx</h1>
          <p className={styles.batchMetaLine}>
            <span>Government · 1993 · Mixed</span>
            <span aria-hidden="true">·</span>
            <span>Mixed · 60 objective · 10 theory</span>
          </p>
          <p className={styles.progressPrimary}>70 of 70 saved from this import</p>
          <ul className={styles.sectionProgress}>
            <li>
              <span>Objective · 60 of 60 saved</span>
              <span className={styles.sectionProgressMeta} />
              <span className={styles.sectionProgressMeta}>Government 1993 Mixed</span>
            </li>
            <li>
              <span>Theory · 10 of 10 saved</span>
              <span className={styles.sectionProgressMeta} />
              <span className={styles.sectionProgressMeta}>Government 1993 Mixed</span>
            </li>
          </ul>
        </div>
      </section>

      <section className={styles.destinationModeBar} data-testid="preview-destination-mode">
        <p className={styles.hint}>Use one Mixed paper for the full exam (objective then theory), or keep separate papers.</p>
        <div className={styles.destinationModeActions}>
          <button type="button" className={common.button}>One Mixed paper</button>
          <button type="button" className={common.buttonSecondary}>Use separate papers</button>
        </div>
      </section>

      <article className={styles.sectionCard} data-testid="preview-mixed-card" style={{ marginTop: "0.75rem" }}>
        <header className={styles.sectionCardHead}>
          <div className={styles.sectionHeadMain}>
            <strong>Government 1993 Mixed</strong>
            <span className={styles.statusTag}>Mixed</span>
            <span className={styles.sectionMeta}>70 questions</span>
            <span className={styles.sectionMeta}>70 saved from this import</span>
            <span className={styles.statusTag} data-status="ready">Linked</span>
          </div>
        </header>
        <div className={styles.linkedSummary}>
          <p className={styles.hint}>Linked to: Government · 1993 · Mixed · 70 questions on paper</p>
          <div className={styles.linkedActions}>
            <a href="#paper" className={styles.metaLink}>Open paper</a>
          </div>
        </div>
      </article>

      <section style={{ marginTop: "1.5rem" }} data-testid="preview-subject-selector">
        <p className={common.label}>Subject</p>
        <div
          style={{
            border: "1px solid #cbd5e1",
            borderRadius: 8,
            background: "#fff",
            maxHeight: 280,
            overflow: "auto",
            boxShadow: "0 8px 24px rgba(15, 23, 42, 0.12)",
          }}
        >
          <div style={{ padding: "0.55rem 0.75rem", borderBottom: "1px solid #e2e8f0", background: "#f8fafc" }}>
            <input
              readOnly
              value="Gov"
              aria-label="Search subjects"
              style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "0.4rem 0.55rem" }}
            />
          </div>
          {["Geography", "Government", "Graphic Design"].map((name, index) => (
            <div
              key={name}
              style={{
                padding: "0.55rem 0.75rem",
                background: index === 1 ? "#ecfeff" : "#fff",
                outline: index === 1 ? "2px solid #0f766e" : "none",
                outlineOffset: -2,
              }}
            >
              {name}
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
