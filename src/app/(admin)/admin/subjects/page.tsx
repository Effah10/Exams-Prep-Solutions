import type { Metadata } from "next";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";

import { AdminPageHeader } from "@/components/admin/admin-page-header";
import { StatusBadge } from "@/components/admin/status-badge";
import { EmptyState } from "@/components/feedback/empty-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { setSubjectActiveAction } from "@/lib/content/actions";
import { listSubjects } from "@/lib/content/queries";
import { adminRoutes } from "@/lib/constants/routes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("adminSubjects") };
}

export default async function AdminSubjectsPage() {
  const subjects = await listSubjects();
  const t = await getTranslations("admin.subjects");
  const format = await getFormatter();

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title={t("title")}
        description={t("description")}
        actions={<Button href={`${adminRoutes.subjects}/new`}>{t("add")}</Button>}
      />
      {subjects.length === 0 ? (
        <EmptyState title={t("emptyTitle")} description={t("emptyBody")}>
          <Button href={`${adminRoutes.subjects}/new`}>{t("add")}</Button>
        </EmptyState>
      ) : (
        <Card className="overflow-hidden p-0">
          <div className="hidden grid-cols-[1fr_5rem_6rem_9rem] gap-3 border-b border-border px-4 py-3 text-xs font-medium uppercase tracking-wide text-muted md:grid">
            <span>{t("columnSubject")}</span>
            <span>{t("columnOrder")}</span>
            <span>{t("columnStatus")}</span>
            <span className="text-right">{t("columnActions")}</span>
          </div>
          <ul>
            {subjects.map((subject) => (
              <li key={subject.id} className="border-b border-border px-4 py-4 last:border-b-0">
                <div className="grid items-center gap-3 md:grid-cols-[1fr_5rem_6rem_9rem]">
                  <div>
                    <Link href={`${adminRoutes.subjects}/${subject.id}`} className="font-medium text-foreground hover:text-sea-blue">
                      {subject.name}
                    </Link>
                    <p className="mt-1 text-sm text-muted">{subject.description || t("noDescription")}</p>
                  </div>
                  <p className="text-sm">{format.number(subject.displayOrder)}</p>
                  <StatusBadge value={subject.isActive ? "active" : "inactive"} />
                  <div className="flex flex-wrap gap-2 md:justify-end">
                    <Button href={`${adminRoutes.subjects}/${subject.id}`} variant="secondary">
                      {t("edit")}
                    </Button>
                    <form action={setSubjectActiveAction}>
                      <input type="hidden" name="id" value={subject.id} />
                      <input type="hidden" name="isActive" value={subject.isActive ? "false" : "true"} />
                      <Button type="submit" variant="ghost">
                        {subject.isActive ? t("deactivate") : t("activate")}
                      </Button>
                    </form>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
