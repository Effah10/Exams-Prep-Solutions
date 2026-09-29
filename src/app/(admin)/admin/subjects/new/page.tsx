import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { adminContentRoutes } from "@/components/admin/content/content-routes";
import { SubjectNewView } from "@/components/admin/content/subject-views";
import { createSubjectAction } from "@/lib/content/manage-actions";
import { availableCatalogueEntries } from "@/lib/content/manage-rules";
import { listManageSubjects } from "@/lib/content/manage-supabase";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("addSubject") };
}

export default async function NewSubjectPage() {
  const result = await listManageSubjects();

  return (
    <SubjectNewView
      catalogue={result.ok ? availableCatalogueEntries(result.data.map((row) => row.slug)) : null}
      routes={adminContentRoutes}
      createAction={createSubjectAction}
    />
  );
}
