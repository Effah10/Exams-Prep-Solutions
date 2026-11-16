import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { ImportListView } from "@/components/admin/import/import-views";
import { getAdminContext } from "@/lib/admin/access";
import { hasAdminPermission } from "@/lib/admin/permissions";
import { getExamPaper } from "@/lib/content/exam-paper-supabase";
import { listQuestionChoices } from "@/lib/content/question-supabase";
import { listImportBatches } from "@/lib/import/import-batch-supabase";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("adminImport") };
}

export default async function AdminImportListPage({
  searchParams,
}: {
  searchParams: Promise<{ paper?: string }>;
}) {
  const context = await getAdminContext();
  if (context.state !== "ok") return null;
  const query = await searchParams;
  const supabase = await createSupabaseServerClient();
  const [batches, choices, targetPaper] = await Promise.all([
    listImportBatches(supabase),
    listQuestionChoices(),
    query.paper ? getExamPaper(query.paper) : Promise.resolve({ ok: true as const, data: null }),
  ]);
  const subjects = choices.ok ? choices.data.subjects.map((subject) => ({ id: subject.id, name: subject.name })) : [];
  const paper = targetPaper.ok ? targetPaper.data : null;
  return (
    <ImportListView
      batches={batches}
      canEdit={hasAdminPermission(context.access, "content.edit")}
      examPaperId={paper?.id ?? query.paper}
      subjects={subjects}
      targetPaper={
        paper
          ? {
              id: paper.id,
              subjectId: paper.subjectId,
              subjectName: paper.subjectName,
              year: paper.year,
              paperType: paper.paperType,
              examBody: paper.examBody,
              examination: paper.examination,
              session: paper.session,
              countryCode: paper.countryCode,
              paperNumber: paper.paperNumber,
              status: paper.status,
              questionCount: paper.readiness.memberCount,
            }
          : null
      }
    />
  );
}
