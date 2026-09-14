import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AdminPageHeader } from "@/components/admin/admin-page-header";
import { SubjectForm } from "@/components/forms/subject-form";
import { Card } from "@/components/ui/card";
import { getSubject } from "@/lib/content/queries";

export const metadata: Metadata = {
  title: "Edit subject",
};

export default async function EditSubjectPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const subject = await getSubject(id);

  if (!subject) {
    notFound();
  }

  return (
    <div className="space-y-6">
      <AdminPageHeader title={`Edit ${subject.name}`} description="Update the name, order or availability." />
      <Card className="max-w-xl">
        <SubjectForm subject={subject} />
      </Card>
    </div>
  );
}
