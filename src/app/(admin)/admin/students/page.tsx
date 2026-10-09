import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminAccessState } from "@/components/admin/admin-access-state";
import { AdminStudentsDirectory } from "@/components/admin/students/admin-students-directory";
import { requireAdminPermission } from "@/lib/admin/access";
import { loadAdminStudentDirectory, parseStudentFilters } from "@/lib/admin/student-access";
import { adminRoutes } from "@/lib/constants/routes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin.students");
  return { title: t("title") };
}

export default async function AdminStudentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const gate = await requireAdminPermission("students.view");
  if (!gate.ok) return gate.reason === "denied" ? null : <AdminAccessState state="forbidden" />;
  const params = await searchParams;
  const filters = parseStudentFilters(params);
  const [result, t] = await Promise.all([loadAdminStudentDirectory(filters), getTranslations("admin.students")]);
  return (
    <AdminStudentsDirectory
      directory={result.ok ? result.data : null}
      filters={filters}
      basePath={adminRoutes.students}
      notice={params.deleted === "1" ? t("manage.deleted") : null}
    />
  );
}
