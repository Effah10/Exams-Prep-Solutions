import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminPageHeader } from "@/components/admin/admin-page-header";
import { SubjectForm } from "@/components/forms/subject-form";
import { Card } from "@/components/ui/card";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("addSubject") };
}

export default async function NewSubjectPage() {
  const t = await getTranslations("admin.subjects");

  return (
    <div className="space-y-6">
      <AdminPageHeader title={t("newTitle")} description={t("newDescription")} />
      <Card className="max-w-xl">
        <SubjectForm />
      </Card>
    </div>
  );
}
