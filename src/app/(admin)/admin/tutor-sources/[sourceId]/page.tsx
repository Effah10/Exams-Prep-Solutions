import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { TutorSourceEditor } from "@/components/admin/tutor/tutor-source-editor";
import { getAdminContext } from "@/lib/admin/access";
import { hasAdminPermission } from "@/lib/admin/permissions";
import {
  loadTutorSourceDesk,
  readTutorCurriculumBatchAction,
  readTutorDocumentPageReviewAction,
  readTutorOriginalAction,
} from "@/lib/admin/tutor-desk-actions";
import { adminRoutes } from "@/lib/constants/routes";
import { listTutorAdminSubjects } from "@/lib/content/queries";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("adminTutorSources") };
}

export default async function TutorSourcePage({ params }: { params: Promise<{ sourceId: string }> }) {
  const context = await getAdminContext();
  if (context.state !== "ok") return null;
  const { sourceId } = await params;
  const [loaded, subjects] = await Promise.all([loadTutorSourceDesk(sourceId), listTutorAdminSubjects()]);
  if (loaded.status !== "ok") notFound();
  const original = loaded.model.original ? await readTutorOriginalAction(loaded.model.original.id) : null;
  const batch = loaded.model.original ? await readTutorCurriculumBatchAction(loaded.model.original.id) : null;
  const continuation = batch?.status === "ok" ? batch.batch : null;
  const pageReview = continuation?.fileId
    ? await readTutorDocumentPageReviewAction(continuation.fileId)
    : null;
  const pdf = loaded.model.original?.filename.toLowerCase().endsWith(".pdf") === true || original?.status === "ok" && original.original.mimeType === "application/pdf";
  return (
    <TutorSourceEditor
      initial={loaded.model}
      subjects={subjects.map((subject) => ({ id: subject.id, name: subject.name, isActive: subject.isActive }))}
      canEdit={hasAdminPermission(context.access, "content.edit")}
      canPublish={hasAdminPermission(context.access, "content.publish")}
      basePath={adminRoutes.tutorSources}
      pageKind={pdf ? "pdf" : "text"}
      extractionNotes={original?.status === "ok" ? original.original.extractionNotes : []}
      continuation={continuation}
      documentSummary={loaded.documentSummary ?? null}
      initialEmptyPages={pageReview?.status === "ok" ? pageReview.emptyPages : []}
      initialBlankPages={pageReview?.status === "ok" ? pageReview.blankPages : []}
    />
  );
}
