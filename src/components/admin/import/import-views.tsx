import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { Banner, PageHead } from "@/components/admin/content/content-parts";
import { DeleteAbandonedImportButton } from "@/components/admin/import/import-removal";
import { ImportUploadForm } from "@/components/admin/import/import-upload-form";
import { ImportWorkspace } from "@/components/admin/import/import-workspace";
import common from "@/components/admin/content/admin-content.module.css";
import dash from "@/components/admin/admin-dashboard.module.css";
import styles from "@/components/admin/import/import.module.css";
import { adminRoutes } from "@/lib/constants/routes";
import type { ImportBatchListItem, ImportBatchRecord } from "@/lib/import/import-batch-supabase";
import { uploadImportDocxAction } from "@/lib/import/import-batch-actions";
import { importListStatus } from "@/lib/import/batch-rules";
import { paperDisplayName } from "@/lib/content/exam-paper-rules";

const PAPER_TYPES = ["objective", "theory", "mixed", "practical"] as const;

/** The same generated name the exam paper pages show; the stored title only when details are missing. */
export function linkedPaperLabel(
  batch: Pick<ImportBatchListItem, "examPaperId" | "paperTitle" | "paperSubject" | "paperYear">,
  typeLabel: string | null,
  noPaper: string,
  unknown: string,
) {
  if (!batch.examPaperId) return noPaper;
  const hasDetails = Boolean(batch.paperSubject || batch.paperYear || typeLabel);
  if (hasDetails) return paperDisplayName({ subjectName: batch.paperSubject, year: batch.paperYear, typeLabel });
  return batch.paperTitle || unknown;
}

export async function paperTypeLabel(paperType: string | null) {
  const types = await getTranslations("admin.examPapers.types");
  return paperType && PAPER_TYPES.includes(paperType as (typeof PAPER_TYPES)[number]) ? types(paperType as (typeof PAPER_TYPES)[number]) : null;
}

export async function ImportListView({
  batches,
  canEdit,
  examPaperId,
  importHref = `${adminRoutes.questions}/import`,
  backHref = adminRoutes.questions,
}: {
  batches: ImportBatchListItem[] | null;
  canEdit: boolean;
  examPaperId?: string;
  importHref?: string;
  backHref?: string;
}) {
  const t = await getTranslations("admin.import");
  const typeLabels = new Map(await Promise.all((batches ?? []).map(async (batch) => [batch.id, await paperTypeLabel(batch.paperType)] as const)));
  return (
    <div className={`${dash.dashboard} ${styles.page}`}>
      <PageHead
        title={t("title")}
        subtitle={t("subtitle")}
        back={{ href: backHref, label: t("backToQuestions") }}
      />
      {!canEdit ? <Banner tone="info">{t("viewOnly")}</Banner> : null}
      {canEdit ? <ImportUploadForm action={uploadImportDocxAction} examPaperId={examPaperId} /> : null}
      {!batches ? (
        <Banner tone="error">{t("loadError")}</Banner>
      ) : batches.length ? (
        <div className={styles.list}>
          {batches.map((batch) => {
            const progress = batch.progress ?? { total: 0, saved: 0, skipped: 0, ready: 0, needs: 0 };
            const status = importListStatus(batch.status, progress);
            return (
              <article key={batch.id} className={styles.row} data-testid="import-list-row">
                <Link href={`${importHref}/${batch.id}`} className={common.nameLink}>{batch.sourceFilename}</Link>
                <span>{linkedPaperLabel(batch, typeLabels.get(batch.id) ?? null, t("noPaper"), t("linkedPaperUnknown"))}</span>
                <span>{t(`batchStatuses.${status}`)}</span>
                <span className={styles.hint} data-testid="import-list-counts">{t("listCounts", progress)}</span>
                {status === "abandoned" ? (
                  <DeleteAbandonedImportButton batchId={batch.id} />
                ) : (
                  <Link href={`${importHref}/${batch.id}`} className={common.buttonSecondary}>{t("resume")}</Link>
                )}
              </article>
            );
          })}
        </div>
      ) : (
        <p className={styles.hint}>{t("emptyList")}</p>
      )}
    </div>
  );
}

export async function ImportWorkspaceView({
  batch,
  papers,
  topics,
  paperHref,
  resume,
  listHref = `${adminRoutes.questions}/import`,
}: {
  batch: ImportBatchRecord | null;
  papers: { id: string; title: string }[];
  topics: { id: string; name: string }[];
  paperHref?: string;
  resume?: boolean;
  listHref?: string;
}) {
  const t = await getTranslations("admin.import");
  const paperLabel = batch
    ? linkedPaperLabel(batch, await paperTypeLabel(batch.paperType), t("noPaper"), t("linkedPaperUnknown"))
    : null;
  if (!batch) {
    return (
      <div className={`${dash.dashboard} ${styles.page}`}>
        <Banner tone="error">{t("loadError")}</Banner>
        <Link href={listHref} className={common.buttonSecondary}>{t("backToList")}</Link>
      </div>
    );
  }
  return (
    <div className={`${dash.dashboard} ${styles.page}`}>
      <PageHead
        title={t("workspaceTitle")}
        back={{ href: listHref, label: t("backToList") }}
      />
      <ImportWorkspace batch={batch} papers={papers} topics={topics} listHref={listHref} paperHref={paperHref} paperLabel={paperLabel ?? undefined} resume={resume} />
    </div>
  );
}
