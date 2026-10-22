import { notFound } from "next/navigation";

import { TutorCurriculumRange } from "@/components/admin/tutor/tutor-curriculum-range";
import { getAdminContext } from "@/lib/admin/access";
import { hasAdminPermission } from "@/lib/admin/permissions";
import { readTutorCurriculumFileAction, readTutorCurriculumRangesAction } from "@/lib/admin/tutor-desk-actions";
import { curriculumRangeChoice } from "@/lib/tutor/knowledge/curriculum-range.ts";

export default async function TutorCurriculumRangePage({
  params,
  searchParams,
}: {
  params: Promise<{ fileId: string }>;
  searchParams: Promise<{ from?: string }>;
}) {
  const [{ fileId }, query, context] = await Promise.all([params, searchParams, getAdminContext()]);
  if (context.state !== "ok") return null;
  const loaded = await readTutorCurriculumFileAction(fileId);
  if (loaded.status !== "ok") notFound();
  const listed = await readTutorCurriculumRangesAction(fileId);
  if (listed.status === "error" && listed.code !== "unavailable") notFound();
  const ranges = listed.status === "ok" ? listed.ranges.ranges : [];
  const sourceId = query.from && /^[0-9a-f-]{36}$/i.test(query.from) ? query.from : null;
  const owned = sourceId ? ranges.find((range) => range.sourceId === sourceId) : null;
  const after = owned ? owned.end : ranges.reduce((end, range) => Math.max(end, range.end), 0) || null;
  return (
    <TutorCurriculumRange
      fileId={loaded.file.fileId}
      filename={loaded.file.filename}
      pageCount={loaded.file.pageCount}
      ranges={ranges}
      suggestion={curriculumRangeChoice(loaded.file.pageCount, ranges, after)}
      sourceId={sourceId}
      canDelete={hasAdminPermission(context.access, "content.edit")}
    />
  );
}
