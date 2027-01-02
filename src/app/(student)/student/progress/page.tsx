import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { StudentProgressView } from "@/components/student/progress/student-progress-view";
import { requireStudent } from "@/lib/auth/require-student";
import { parseProgressMode, parseProgressPage, parseProgressView } from "@/lib/student/progress/links";
import { loadRankingSummary } from "@/lib/student/rankings/queries";
import { loadProgressHistory, loadProgressSummary } from "@/lib/student/progress/queries";
import { getStudentUnreadResultCount } from "@/lib/student/results/unread-queries";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("studentProgress") };
}

export default async function StudentProgressPage({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string; subject?: string; page?: string; history?: string }>;
}) {
  await requireStudent();
  const query = await searchParams;
  const ranking = await loadRankingSummary();
  const mode = parseProgressMode(query.mode);
  const page = parseProgressPage(query.page);
  const view = parseProgressView(query.history);
  const [summary, unread] = await Promise.all([loadProgressSummary(), getStudentUnreadResultCount()]);
  const requested = query.subject?.trim() ?? "";
  const subject = summary.status === "ok" ? summary.data.subjects.find((item) => item.slug === requested) : undefined;
  const history = summary.status === "ok"
    ? await loadProgressHistory({
        mode,
        subjectId: requested ? subject?.id ?? "00000000-0000-0000-0000-000000000000" : null,
        page,
        view,
      })
    : summary;

  const status = summary.status !== "ok" ? summary.status : history.status;
  return (
    <StudentProgressView
      status={status}
      summary={summary.status === "ok" ? summary.data : null}
      history={history.status === "ok" ? history.data : null}
      mode={mode}
      subject={subject?.slug ?? ""}
      page={page}
      view={view}
      unread={unread}
      ranking={ranking.status === "ok" ? ranking.data : null}
    />
  );
}
