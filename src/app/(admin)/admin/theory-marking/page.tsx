import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminAccessState } from "@/components/admin/admin-access-state";
import { TheoryAutoSetupView } from "@/components/admin/theory-marking/theory-auto-setup-view";
import { TheoryMarkingQueue } from "@/components/admin/theory-marking/theory-marking-queue";
import { TheoryMarkingTabs } from "@/components/admin/theory-marking/theory-marking-tabs";
import { requireAdminPermission } from "@/lib/admin/access";
import { theoryAutoProcessingStatus } from "@/lib/admin/theory-auto-processing";
import { parseTheoryAutoSetupFilters } from "@/lib/admin/theory-auto-setup";
import { loadTheoryAutoSetupPage } from "@/lib/admin/theory-auto-setup-queries";
import { parseTheoryMarkingFilters } from "@/lib/admin/theory-marking";
import { loadTheoryAutoExceptions } from "@/lib/admin/theory-auto-actions";
import { loadTheoryMarkingQueue } from "@/lib/admin/theory-marking-queries";
import { adminRoutes } from "@/lib/constants/routes";
import team from "@/components/admin/admin-team.module.css";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin.theoryMarking");
  return { title: t("title") };
}

export default async function AdminTheoryMarkingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return gate.reason === "denied" ? null : <AdminAccessState state="forbidden" />;

  const params = await searchParams;
  const setupFilters = parseTheoryAutoSetupFilters(params);
  const submissionFilters = parseTheoryMarkingFilters(params);
  const t = await getTranslations("admin.theoryMarking");
  const processing = theoryAutoProcessingStatus();

  if (setupFilters.tab === "setup") {
    const setup = await loadTheoryAutoSetupPage(setupFilters);
    return (
      <div className={team.page}>
        <header className={team.head}>
          <div>
            <h1 className={team.title}>{t("title")}</h1>
            <p className={team.subtitle}>{t("subtitle")}</p>
          </div>
        </header>
        <TheoryMarkingTabs
          basePath={adminRoutes.theoryMarking}
          active="setup"
          submissionFilters={submissionFilters}
          setupFilters={setupFilters}
        />
        <TheoryAutoSetupView page={setup} filters={setupFilters} processing={processing} basePath={adminRoutes.theoryMarking} />
      </div>
    );
  }

  const [queue, exceptions] = await Promise.all([loadTheoryMarkingQueue(submissionFilters), loadTheoryAutoExceptions()]);
  return (
    <TheoryMarkingQueue
      queue={queue}
      filters={submissionFilters}
      basePath={adminRoutes.theoryMarking}
      exceptions={exceptions}
      tabs={(
        <TheoryMarkingTabs
          basePath={adminRoutes.theoryMarking}
          active="submissions"
          submissionFilters={submissionFilters}
          setupFilters={setupFilters}
        />
      )}
      processing={processing}
    />
  );
}
