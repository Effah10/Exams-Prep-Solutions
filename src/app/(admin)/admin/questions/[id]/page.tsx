import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { adminQuestionRoutes } from "@/components/admin/content/content-routes";
import { QuestionDetailView, QuestionLoadError } from "@/components/admin/content/question-views";
import { getAdminContext } from "@/lib/admin/access";
import { hasAdminPermission, hasContentDraftWrite } from "@/lib/admin/permissions";
import { loadTheoryAutoGuideAction } from "@/lib/admin/theory-auto-guide-actions";
import { theoryAutoProcessingStatus } from "@/lib/admin/theory-auto-processing";
import { sanitizePaperQueue, sanitizePaperReturnPath } from "@/lib/content/exam-paper-rules";
import { questionStatusAction, saveQuestionAction } from "@/lib/content/question-actions";
import { parseQuestionNotice, sanitizeReturnQuery } from "@/lib/content/question-rules";
import { getQuestionRecord, listQuestionChoices } from "@/lib/content/question-supabase";
import { adminRoutes } from "@/lib/constants/routes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("editQuestion") };
}

export default async function AdminQuestionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string; from?: string; paperReturn?: string; paperQueue?: string }>;
}) {
  const context = await getAdminContext();
  if (context.state !== "ok") return null;

  const [{ id }, query] = await Promise.all([params, searchParams]);
  const [record, choices] = await Promise.all([getQuestionRecord(id), listQuestionChoices()]);
  const from = sanitizeReturnQuery(query.from);
  const paperReturn = sanitizePaperReturnPath(query.paperReturn);
  const paperQueue = sanitizePaperQueue(query.paperQueue);
  if (!record.ok) return <QuestionLoadError routes={adminQuestionRoutes} from={from} />;
  if (!record.data) notFound();
  const canMark = hasAdminPermission(context.access, "assessments.mark");
  const guide = canMark && record.data.questionType === "theory" ? await loadTheoryAutoGuideAction(record.data.id) : null;

  return (
    <QuestionDetailView
      record={record.data}
      choices={choices.ok ? choices.data : null}
      autoGuide={guide?.ok ? guide.guide : null}
      autoGuideUnavailable={Boolean(guide && !guide.ok)}
      autoProcessing={canMark ? theoryAutoProcessingStatus() : null}
      autoSetupHref={canMark ? `${adminRoutes.theoryMarking}?tab=setup` : null}
      permissions={{ edit: hasContentDraftWrite(context.access), publish: hasAdminPermission(context.access, "content.publish") }}
      canDelete={hasAdminPermission(context.access, "content.delete")}
      notice={parseQuestionNotice(query.notice)}
      from={from}
      paperReturn={paperReturn}
      paperQueue={paperQueue}
      routes={adminQuestionRoutes}
      saveAction={saveQuestionAction}
      statusAction={questionStatusAction}
    />
  );
}
