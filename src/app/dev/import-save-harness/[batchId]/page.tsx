import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ADMIN_FIXTURE_NAMES, adminFixtureAccess, allowDevFixtures } from "@/app/dev/_fixtures/admin";
import { AdminShell } from "@/components/admin/admin-shell";
import { ImportWorkspaceView } from "@/components/admin/import/import-views";
import { adminScopeLabel } from "@/lib/admin/labels";
import { adminNavGroups } from "@/lib/admin/navigation";
import { isImportHarnessActive, loadHarnessDb } from "@/lib/import/harness-loader";
import { importPrimaryPaperId } from "@/lib/import/mixed-destination";

export const dynamic = "force-dynamic";

export default async function ImportSaveHarnessBatchPage({
  params,
  searchParams,
}: {
  params: Promise<{ batchId: string }>;
  searchParams: Promise<{ resume?: string; theme?: string }>;
}) {
  if (process.env.NODE_ENV === "production" || !allowDevFixtures() || !isImportHarnessActive()) notFound();
  const { harnessEditor, loadHarnessBatch, loadHarnessDraftPapers, loadHarnessSubjects } = await loadHarnessDb();
  const { batchId } = await params;
  const { resume, theme } = await searchParams;
  const batch = await loadHarnessBatch(batchId);
  if (!batch) notFound();
  if (batch.examPaperId) {
    await harnessEditor().supabase.rpc("admin_refresh_import_batch_duplicates", { p_batch_id: batch.id });
    const refreshed = await loadHarnessBatch(batchId);
    if (refreshed) batch.items = refreshed.items;
  }

  const persona = "super" as const;
  const access = adminFixtureAccess(persona);
  const t = await getTranslations("admin.levels");
  const [papers, subjects] = await Promise.all([loadHarnessDraftPapers(), loadHarnessSubjects()]);
  const destinationPaperId = importPrimaryPaperId({
    examPaperId: batch.examPaperId,
    sections: batch.sections.map((section) => ({
      kind: section.kind,
      examPaperId: section.examPaperId,
      paperType: section.linkedPaper?.paperType ?? null,
    })),
  });

  return (
    <AdminShell
      fullName={ADMIN_FIXTURE_NAMES[persona]}
      levelLabel={t(access.level)}
      scopeLabel={adminScopeLabel(access, t("tabtech"))}
      theme={theme === "dark" ? "dark" : "light"}
      navGroups={adminNavGroups(access)}
    >
      <ImportWorkspaceView
        batch={batch}
        papers={papers}
        subjects={subjects.map((subject) => ({ id: subject.id, name: subject.name }))}
        topics={[]}
        listHref="/dev/import-save-harness"
        paperHref={destinationPaperId ? `/dev/import-save-harness/paper/${destinationPaperId}` : undefined}
        resume={resume === "1"}
      />
    </AdminShell>
  );
}
