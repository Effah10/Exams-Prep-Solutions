import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { TutorSourceEditor } from "@/components/admin/tutor/tutor-source-editor";
import { getAdminContext } from "@/lib/admin/access";
import { hasAdminPermission } from "@/lib/admin/permissions";
import { readTutorCurriculumBatchAction, readTutorOriginalAction, readTutorWorkspaceAction } from "@/lib/admin/tutor-desk-actions";
import { adminRoutes } from "@/lib/constants/routes";
import { listTutorAdminSubjects } from "@/lib/content/queries";
import { titleFromFilename, tutorReloadSections, type TutorDeskSnapshot } from "@/lib/tutor/knowledge/desk-state.ts";
import { extractTutorPlainText } from "@/lib/tutor/knowledge/extract.ts";
import { parseTutorPdfExtraction } from "@/lib/tutor/knowledge/pdf-extract.ts";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("adminTutorSources") };
}

export default async function TutorOriginalPage({ params }: { params: Promise<{ originalId: string }> }) {
  const context = await getAdminContext();
  if (context.state !== "ok") return null;
  const { originalId } = await params;
  const [loaded, subjects, workspace, batch] = await Promise.all([
    readTutorOriginalAction(originalId),
    listTutorAdminSubjects(),
    readTutorWorkspaceAction(originalId),
    readTutorCurriculumBatchAction(originalId),
  ]);
  if (loaded.status !== "ok") notFound();
  if (loaded.original.sourceId) redirect(`${adminRoutes.tutorSources}/${loaded.original.sourceId}`);
  const saved = workspace.status === "ok" ? workspace.workspace : null;
  const pdf = loaded.original.mimeType === "application/pdf" || loaded.original.filename.toLowerCase().endsWith(".pdf");
  const extracted = pdf ? parseTutorPdfExtraction(loaded.original.text) : extractTutorPlainText(loaded.original.text);
  const model: TutorDeskSnapshot = {
    original: {
      id: loaded.original.originalId,
      filename: loaded.original.filename,
      byteSize: loaded.original.byteSize,
      sha256: loaded.original.sha256,
    },
    sourceId: null,
    versionId: null,
    versionNumber: null,
    approvedNumber: null,
    status: "staged",
    loadedRevision: saved?.contentSha256 ?? null,
    extractionReviewed: saved?.extractionReviewed === true,
    countryCode: saved?.countryCode ?? "",
    curriculumCode: saved?.curriculumCode ?? "",
    subjectId: saved?.subjectId ?? "",
    levelCode: saved?.levelCode ?? "",
    languageCode: saved?.languageCode ?? "",
    documentTitle: saved?.documentTitle ?? titleFromFilename(loaded.original.filename),
    resourceKind: saved?.resourceKind === "syllabus_objective"
      || saved?.resourceKind === "teaching_explanation"
      || saved?.resourceKind === "exercise"
      || saved?.resourceKind === "answer_key"
      || saved?.resourceKind === "marking_scheme"
      ? saved.resourceKind
      : "",
    provenanceLabel: saved?.provenanceLabel ?? "",
    provenanceNote: saved?.provenanceNote ?? "",
    sourceUri: saved?.sourceUri ?? "",
    sections: [...tutorReloadSections({ workspace: saved, extracted: extracted.sections })],
  };
  return (
    <TutorSourceEditor
      initial={model}
      subjects={subjects.map((subject) => ({ id: subject.id, name: subject.name, isActive: subject.isActive }))}
      canEdit={hasAdminPermission(context.access, "content.edit")}
      canPublish={hasAdminPermission(context.access, "content.publish")}
      basePath={adminRoutes.tutorSources}
      pageKind={pdf ? "pdf" : "text"}
      extractionNotes={loaded.original.extractionNotes}
      continuation={batch.status === "ok" ? batch.batch : null}
    />
  );
}
