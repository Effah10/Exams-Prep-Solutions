import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ImportWorkspaceView } from "@/components/admin/import/import-views";
import { ImportReviewRecovery } from "@/components/admin/import/import-review-recovery";
import { AdminAccessState } from "@/components/admin/admin-access-state";
import { requireAdminPermission } from "@/lib/admin/access";
import { adminRoutes } from "@/lib/constants/routes";
import { attachDuplicateMatches, loadImportBatch } from "@/lib/import/import-batch-supabase";
import { importPrimaryPaperId } from "@/lib/import/mixed-destination";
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
  searchParams: Promise<{ resume?: string; item?: string }>;
}) {
  const { batchId } = await params;
  const { resume, item } = await searchParams;
  const gate = await requireAdminPermission("content.view");
  if (!gate.ok) return <AdminAccessState state="forbidden" />;
  const writeGate = await requireAdminPermission("content.draftWrite");
  const deleteGate = await requireAdminPermission("content.delete");
  const supabase = await createSupabaseServerClient();
  let batch: Awaited<ReturnType<typeof loadImportBatch>> = null;
  try {
    batch = await loadImportBatch(supabase, batchId);
  } catch (error) {
    console.error("[import-review] load", batchId, error instanceof Error ? error.name : "error");
  }
  if (!batch) {
    const { data: existing, error: existingError } = await supabase
      .from("import_batches")
      .select("id, status, extracted_at")
      .eq("id", batchId)
      .maybeSingle();
    if (existingError) console.error("[import-review] existence", existingError.code ?? "unknown");
    if (!existing && !existingError) notFound();
    const processing = Boolean(existing && !existing.extracted_at && existing.status !== "failed");
    return <ImportReviewRecovery batchId={batchId} processing={processing} />;
  }

  const destinationPaperId = importPrimaryPaperId({
    examPaperId: batch.examPaperId,
    sections: batch.sections.map((section) => ({
      kind: section.kind,
      examPaperId: section.examPaperId,
      paperType: section.linkedPaper?.paperType ?? null,
    })),
  });

  const [{ data: papers }, { data: subjects }, { data: topics }] = await Promise.all([
    supabase.from("exam_papers").select("id, title, paper_type, subject_id, year, paper_number, exam_body, session, status, updated_at, subjects(name)").eq("status", "draft").order("updated_at", { ascending: false }).limit(100),
    supabase.from("subjects").select("id, name").eq("is_active", true).order("name"),
    destinationPaperId
      ? supabase
          .from("exam_papers")
          .select("subject_id")
          .eq("id", destinationPaperId)
          .maybeSingle()
          .then(async ({ data: paper }) =>
            paper?.subject_id
              ? supabase.from("topics").select("id, name").eq("subject_id", paper.subject_id).eq("is_active", true).order("display_order")
              : { data: [] },
          )
      : Promise.resolve({ data: [] }),
  ]);

  if (destinationPaperId) {
    const { data: paper } = await supabase.from("exam_papers").select("subject_id, title").eq("id", destinationPaperId).maybeSingle();
    if (paper?.title) batch.paperTitle = String(paper.title);
    if (paper?.subject_id) {
      try {
        await attachDuplicateMatches(supabase, batch);
      } catch (error) {
        console.error("[import-review] duplicates", batchId, error instanceof Error ? error.name : "error");
      }
    }
  }

  const paperHref = destinationPaperId ? `${adminRoutes.examPapers}/${destinationPaperId}` : undefined;

  return (
      <ImportWorkspaceView
        batch={batch}
        initialItemId={batch.items.find((entry) => entry.id === item)?.id}
        readOnly={!writeGate.ok}
        papers={(papers ?? []).map((row) => {
          const subjectJoin = Array.isArray(row.subjects) ? row.subjects[0] : row.subjects;
          const subjectName = subjectJoin && typeof subjectJoin === "object" && "name" in subjectJoin
            ? String((subjectJoin as { name?: string }).name ?? "").trim() || null
            : null;
          return {
            id: String(row.id),
            title: String(row.title || "Exam paper"),
            paperType: row.paper_type ? String(row.paper_type) : null,
            subjectId: row.subject_id ? String(row.subject_id) : null,
            subjectName,
            year: row.year == null ? null : Number(row.year),
            paperNumber: row.paper_number ? String(row.paper_number) : null,
            examBody: row.exam_body ? String(row.exam_body).trim() || null : null,
            session: row.session ? String(row.session) : null,
            status: row.status ? String(row.status) : null,
            updatedAt: row.updated_at ? String(row.updated_at) : null,
            questionCount: null,
          };
        })}
        subjects={(subjects ?? []).map((row) => ({ id: String(row.id), name: String(row.name) }))}
        topics={(topics ?? []).map((row) => ({ id: row.id as string, name: row.name as string }))}
        paperHref={paperHref}
        resume={resume === "1"}
        canPermanentlyDelete={deleteGate.ok}
        destinationPaperId={destinationPaperId ?? undefined}
      />
  );
}
