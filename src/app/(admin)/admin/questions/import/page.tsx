import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { ImportListView } from "@/components/admin/import/import-views";
import { getAdminContext } from "@/lib/admin/access";
import { hasAdminPermission } from "@/lib/admin/permissions";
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
  const [batches, choices] = await Promise.all([listImportBatches(supabase), listQuestionChoices()]);
  const subjects = choices.ok ? choices.data.subjects.map((subject) => ({ id: subject.id, name: subject.name })) : [];
  return (
    <ImportListView
      batches={batches}
      canEdit={hasAdminPermission(context.access, "content.edit")}
      examPaperId={query.paper}
      subjects={subjects}
    />
  );
}
