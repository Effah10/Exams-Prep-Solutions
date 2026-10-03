import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ImportWorkspaceView } from "@/components/admin/import/import-views";
import { AdminPermissionGate } from "@/components/admin/admin-permission-gate";
import { adminRoutes } from "@/lib/constants/routes";
import { attachDuplicateMatches, loadImportBatch } from "@/lib/import/import-batch-supabase";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("adminImport") };
}

export default async function AdminImportWorkspacePage({
  params,
  searchParams,
}: {
  params: Promise<{ batchId: string }>;
  searchParams: Promise<{ resume?: string }>;
}) {
  const { batchId } = await params;
  const { resume } = await searchParams;
  const supabase = await createSupabaseServerClient();
  const batch = await loadImportBatch(supabase, batchId);
  if (!batch) notFound();

  const [{ data: papers }, { data: topics }] = await Promise.all([
    supabase.from("exam_papers").select("id, title").eq("status", "draft").order("updated_at", { ascending: false }).limit(100),
    batch.examPaperId
      ? supabase
          .from("exam_papers")
          .select("subject_id")
          .eq("id", batch.examPaperId)
          .maybeSingle()
          .then(async ({ data: paper }) =>
            paper?.subject_id
              ? supabase.from("topics").select("id, name").eq("subject_id", paper.subject_id).eq("is_active", true).order("display_order")
              : { data: [] },
          )
      : Promise.resolve({ data: [] }),
  ]);

  if (batch.examPaperId) {
    const { data: paper } = await supabase.from("exam_papers").select("subject_id, title").eq("id", batch.examPaperId).maybeSingle();
    if (paper?.title && !batch.paperTitle) batch.paperTitle = String(paper.title);
    if (paper?.subject_id) await attachDuplicateMatches(supabase, batch);
  }

  const paperHref = batch.examPaperId ? `${adminRoutes.examPapers}/${batch.examPaperId}` : undefined;

  return (
    <AdminPermissionGate permission="content.edit">
      <ImportWorkspaceView
        batch={batch}
        papers={(papers ?? []).map((row) => ({ id: row.id as string, title: row.title as string }))}
        topics={(topics ?? []).map((row) => ({ id: row.id as string, name: row.name as string }))}
        paperHref={paperHref}
        resume={resume === "1"}
      />
    </AdminPermissionGate>
  );
}
