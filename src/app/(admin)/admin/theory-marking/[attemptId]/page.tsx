import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { AdminAccessState } from "@/components/admin/admin-access-state";
import { TheoryMarkingView } from "@/components/admin/theory-marking/theory-marking-view";
import { requireAdminPermission } from "@/lib/admin/access";
import { loadTheoryAutoGuides } from "@/lib/admin/theory-auto-guide-actions";
import { theoryAutoProcessingStatus } from "@/lib/admin/theory-auto-processing";
import { loadTheoryAiRuns, loadTheoryAssessment } from "@/lib/admin/theory-marking-queries";
import { getTheoryAiSettings } from "@/lib/ai/theory-assessment/server";
import { adminRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";
import team from "@/components/admin/admin-team.module.css";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin.theoryMarking");
  return { title: t("detailTitle") };
}

export default async function AdminTheoryAssessmentPage({ params }: { params: Promise<{ attemptId: string }> }) {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return gate.reason === "denied" ? null : <AdminAccessState state="forbidden" />;
  const { attemptId } = await params;
  const [result, aiRuns, autoGuides] = await Promise.all([loadTheoryAssessment(attemptId), loadTheoryAiRuns(attemptId), loadTheoryAutoGuides(attemptId)]);
  if (result.status !== "ok") {
    if (result.status === "not_found") notFound();
    const t = await getTranslations("admin.theoryMarking");
    return (
      <div className={team.page}>
        <Link href={adminRoutes.theoryMarking} className={team.ghost}>{t("backToQueue")}</Link>
        <p className={cn(team.status, team.statusError)} role="alert">{t("detailLoadError")}</p>
      </div>
    );
  }
  return (
    <TheoryMarkingView
      key={`${result.data.attemptId}:${result.data.assessment.revision}`}
      detail={result.data}
      backHref={adminRoutes.theoryMarking}
      aiRuns={aiRuns}
      aiSettings={getTheoryAiSettings()}
      autoGuides={autoGuides}
      processing={theoryAutoProcessingStatus()}
    />
  );
}
