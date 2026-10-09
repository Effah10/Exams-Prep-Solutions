import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { AdminAccessState } from "@/components/admin/admin-access-state";
import { AdminStudentRecordView } from "@/components/admin/students/admin-student-record-view";
import { requireAdminPermission } from "@/lib/admin/access";
import {
  loadAdminStudent,
  loadAdminStudentLearning,
  loadAdminStudentProfile,
  loadAdminStudentRecord,
  loadAdminStudentSupport,
} from "@/lib/admin/student-access";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin.students");
  return { title: t("detailTitle") };
}

export default async function AdminStudentPage({ params }: { params: Promise<{ id: string }> }) {
  const gate = await requireAdminPermission("students.view");
  if (!gate.ok) return gate.reason === "denied" ? null : <AdminAccessState state="forbidden" />;
  const { id } = await params;
  const [result, record, learning, support] = await Promise.all([
    loadAdminStudent(id),
    loadAdminStudentRecord(id),
    loadAdminStudentLearning(id),
    loadAdminStudentSupport(id),
  ]);
  if (!result.ok) notFound();
  const profile = record ? { phone: record.phone } : await loadAdminStudentProfile(id);
  return <AdminStudentRecordView detail={result.data} record={record} profile={profile} learning={learning} support={support} />;
}
