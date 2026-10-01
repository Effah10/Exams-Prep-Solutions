import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { Banner, PageHead } from "@/components/admin/content/content-parts";
import { ImportUploadForm } from "@/components/admin/import/import-upload-form";
import { ImportWorkspace } from "@/components/admin/import/import-workspace";
import common from "@/components/admin/content/admin-content.module.css";
import dash from "@/components/admin/admin-dashboard.module.css";
import styles from "@/components/admin/import/import.module.css";
import { adminRoutes } from "@/lib/constants/routes";
import type { ImportBatchListItem, ImportBatchRecord } from "@/lib/import/import-batch-supabase";
import { uploadImportDocxAction } from "@/lib/import/import-batch-actions";
import { batchProgress } from "@/lib/import/batch-rules";

export async function ImportListView({
  batches,
  canEdit,
  examPaperId,
}: {
  batches: ImportBatchListItem[] | null;
  canEdit: boolean;
  examPaperId?: string;
}) {
  const t = await getTranslations("admin.import");
  const importHref = `${adminRoutes.questions}/import`;
  return (
    <div className={`${dash.dashboard} ${styles.page}`}>
      <PageHead
        title={t("title")}
        subtitle={t("subtitle")}
        back={{ href: adminRoutes.questions, label: t("backToQuestions") }}
      />
      {!canEdit ? <Banner tone="info">{t("viewOnly")}</Banner> : null}
      {canEdit ? <ImportUploadForm action={uploadImportDocxAction} examPaperId={examPaperId} /> : null}
      {!batches ? (
        <Banner tone="error">{t("loadError")}</Banner>
      ) : batches.length ? (
        <div className={styles.list}>
          {batches.map((batch) => (
            <article key={batch.id} className={styles.row}>
              <Link href={`${importHref}/${batch.id}`} className={common.nameLink}>{batch.sourceFilename}</Link>
              <span>{batch.paperTitle ?? t("noPaper")}</span>
              <span>{t(`batchStatuses.${batch.status}`)}</span>
              <Link href={`${importHref}/${batch.id}`} className={common.buttonSecondary}>{t("resume")}</Link>
            </article>
          ))}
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
}: {
  batch: ImportBatchRecord | null;
  papers: { id: string; title: string }[];
  topics: { id: string; name: string }[];
  paperHref?: string;
}) {
  const t = await getTranslations("admin.import");
  const listHref = `${adminRoutes.questions}/import`;
  if (!batch) {
    return (
      <div className={`${dash.dashboard} ${styles.page}`}>
        <Banner tone="error">{t("loadError")}</Banner>
        <Link href={listHref} className={common.buttonSecondary}>{t("backToList")}</Link>
      </div>
    );
  }
  const progress = batchProgress(batch.items);
  return (
    <div className={`${dash.dashboard} ${styles.page}`}>
      <PageHead
        title={t("workspaceTitle")}
        subtitle={t("workspaceSubtitle", {
          file: batch.sourceFilename,
          total: batch.items.length,
          saved: progress.saved,
          ready: progress.ready,
          needs: progress.needs,
        })}
        back={{ href: listHref, label: t("backToList") }}
      />
      <ImportWorkspace batch={batch} papers={papers} topics={topics} listHref={listHref} paperHref={paperHref} />
    </div>
  );
}
