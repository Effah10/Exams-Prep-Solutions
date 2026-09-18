import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { AdminPageHeader } from "@/components/admin/admin-page-header";
import { SubjectForm } from "@/components/forms/subject-form";
import { Card } from "@/components/ui/card";
import { getSubject } from "@/lib/content/queries";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("editSubject") };
}

export default async function EditSubjectPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const subject = await getSubject(id);
  const t = await getTranslations("admin.subjects");

  if (!subject) {
    notFound();
  }

  return (
    <div className="space-y-6">
      <AdminPageHeader title={t("editTitle", { name: subject.name })} description={t("editDescription")} />
      <Card className="max-w-xl">
        <SubjectForm subject={subject} />
      </Card>
    </div>
  );
}
