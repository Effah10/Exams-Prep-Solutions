import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { TheoryStemRepair } from "@/components/admin/content/theory-audit-repair";
import styles from "@/components/admin/content/theory-audit.module.css";
import builder from "@/components/admin/import/english-exam-builder.module.css";
import { getAdminContext } from "@/lib/admin/access";
import { hasAdminPermission } from "@/lib/admin/permissions";
import { adminRoutes } from "@/lib/constants/routes";
import { loadTheoryAudit } from "@/lib/content/theory-audit-actions";

const ISSUE_CODES = new Set([
  "label_only_part",
  "stem_repeats_part",
  "repeated_sibling_label",
  "flat_structure_with_markers",
  "stem_image_with_parts",
  "missing_answer_mapping",
  "missing_shared_passage",
]);

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin.theoryAudit");
  return { title: t("title") };
}

export default async function TheoryAuditPage() {
  const context = await getAdminContext();
  if (context.state !== "ok") return null;
  const t = await getTranslations("admin.theoryAudit");
  const canPublish = hasAdminPermission(context.access, "content.publish");
  const audit = await loadTheoryAudit();

  return (
    <div className={builder.page}>
      <header className={builder.pageHead}>
        <Link className={builder.link} href={adminRoutes.questions}>{t("back")}</Link>
        <h1>{t("title")}</h1>
        <p className={builder.hint}>{t("lead")}</p>
      </header>
      {!audit.ok ? (
        <p className={builder.error} role="alert">{t(`errors.${audit.error}`)}</p>
      ) : audit.rows.length === 0 ? (
        <p className={builder.success} role="status">{t("empty")}</p>
      ) : (
        <section className={builder.card} aria-labelledby="theory-audit-results">
          <h2 id="theory-audit-results" className={builder.heading}>{t("results", { count: audit.rows.length })}</h2>
          <div className={builder.tableWrap}>
            <table className={builder.table}>
              <thead>
                <tr>
                  <th scope="col">{t("columns.question")}</th>
                  <th scope="col">{t("columns.paper")}</th>
                  <th scope="col">{t("columns.issues")}</th>
                  <th scope="col">{t("columns.action")}</th>
                </tr>
              </thead>
              <tbody>
                {audit.rows.map((row) => (
                  <tr key={row.questionId} className={styles.row}>
                    <td>
                      <Link className={builder.link} href={`${adminRoutes.questions}/${row.questionId}`}>
                        {row.sourceNumber == null ? t("questionUnnumbered") : t("question", { number: row.sourceNumber })}
                      </Link>
                    </td>
                    <td>
                      {[row.subject, row.year, row.paperTitle].filter(Boolean).join(" · ")}
                      <br />
                      <span className={builder.hint}>{t(`status.${row.paperStatus === "published" ? "published" : "draft"}`)}</span>
                    </td>
                    <td>
                      <ul className={styles.issues}>
                        {row.issues.map((issue, index) => (
                          <li key={`${issue.code}-${issue.partKey ?? index}`} className={builder.badge}>
                            {ISSUE_CODES.has(issue.code) ? t(`issues.${issue.code}` as "issues.label_only_part") : issue.code}
                            {issue.partKey ? ` (${issue.partKey})` : ""}
                          </li>
                        ))}
                      </ul>
                    </td>
                    <td>
                      {row.issues.some((issue) => issue.code === "stem_repeats_part") ? (
                        <TheoryStemRepair questionId={row.questionId} canPublish={canPublish} />
                      ) : (
                        <span className={builder.hint}>{t("manualReview")}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
