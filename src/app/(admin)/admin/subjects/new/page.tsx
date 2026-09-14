import type { Metadata } from "next";

import { AdminPageHeader } from "@/components/admin/admin-page-header";
import { SubjectForm } from "@/components/forms/subject-form";
import { Card } from "@/components/ui/card";

export const metadata: Metadata = {
  title: "Add subject",
};

export default function NewSubjectPage() {
  return (
    <div className="space-y-6">
      <AdminPageHeader title="Add subject" description="Give the subject a clear name and display order." />
      <Card className="max-w-xl">
        <SubjectForm />
      </Card>
    </div>
  );
}
