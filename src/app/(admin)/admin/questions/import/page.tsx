import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { ImportListView } from "@/components/admin/import/import-views";
import { getAdminContext } from "@/lib/admin/access";
import { hasAdminPermission } from "@/lib/admin/permissions";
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
  const batches = await listImportBatches(supabase);
  return (
    <ImportListView
      batches={batches}
      canEdit={hasAdminPermission(context.access, "content.edit")}
      examPaperId={query.paper}
    />
  );
}
