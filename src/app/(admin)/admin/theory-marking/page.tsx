import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminAccessState } from "@/components/admin/admin-access-state";
import { TheoryAllocationsOverview, TheoryAllocationsPaper } from "@/components/admin/theory-marking/theory-allocations-view";
import { TheoryMarkingTabs } from "@/components/admin/theory-marking/theory-marking-tabs";
import { TheorySubmissionQueue } from "@/components/admin/theory-marking/theory-submission-queue";
import { requireAdminPermission } from "@/lib/admin/access";
import { loadAllocationOverview, loadAllocationPaper } from "@/lib/admin/theory-allocation-actions";
import { loadTheorySubmissions } from "@/lib/admin/theory-submission-actions";
import { parseSubmissionFilters, type SubmissionFilters } from "@/lib/admin/theory-submissions";
import { adminRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";
import team from "@/components/admin/admin-team.module.css";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin.theoryMarking");
  return { title: t("title") };
}

async function MarksTab({ filters }: { filters: SubmissionFilters }) {
  const t = await getTranslations("admin.theoryMarking");
  const [paper, papers, edit] = await Promise.all([
    filters.paper ? loadAllocationPaper(filters.paper) : null,
    filters.paper ? null : loadAllocationOverview(),
    requireAdminPermission("content.edit"),
  ]);
  if (paper) {
    // A new set of suggestions or approvals starts the form again from the saved marks.
    const version = paper.questions.map((question) => `${question.revision}${JSON.stringify(question.proposed ?? question.active)}`).join("|");
    return <TheoryAllocationsPaper key={version} paper={paper} basePath={adminRoutes.theoryMarking} canEdit={edit.ok} />;
  }
  if (papers) return <TheoryAllocationsOverview papers={papers} basePath={adminRoutes.theoryMarking} />;
  return <p className={cn(team.status, team.statusError)} role="alert">{t("allocation.loadError")}</p>;
}

export default async function AdminTheoryMarkingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return gate.reason === "denied" ? null : <AdminAccessState state="forbidden" />;
  const filters = parseSubmissionFilters(await searchParams);
  const t = await getTranslations("admin.theoryMarking");
  return (
    <div className={team.page}>
      <header className={team.head}>
        <div>
          <h1 className={team.title}>{t("title")}</h1>
          <p className={team.subtitle}>{t("subtitle")}</p>
        </div>
      </header>
      <TheoryMarkingTabs basePath={adminRoutes.theoryMarking} filters={filters} />
      {filters.tab === "marks"
        ? <MarksTab filters={filters} />
        : <TheorySubmissionQueue queue={await loadTheorySubmissions(filters)} filters={filters} basePath={adminRoutes.theoryMarking} />}
    </div>
  );
}
