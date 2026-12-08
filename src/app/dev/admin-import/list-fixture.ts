import type { ImportRemovalPreview } from "@/lib/import/import-batch-actions";
import type { ImportBatchListItem } from "@/lib/import/import-batch-supabase";

const completed = "24000000-0000-4000-8000-000000000001";
const review = "24000000-0000-4000-8000-000000000002";
const failed = "24000000-0000-4000-8000-000000000003";

function row(partial: ImportBatchListItem): ImportBatchListItem {
  return partial;
}

export const DEV_IMPORT_LIST: ImportBatchListItem[] = [
  row({
    id: completed,
    status: "completed",
    sourceFilename: "2022 WASSCE Theory.docx",
    sourceBytes: 2048,
    examPaperId: "24000000-0000-4000-8000-000000000010",
    paperTitle: "Social Studies · 2022 · Theory",
    paperSubject: "Social Studies",
    paperYear: 2022,
    paperType: "theory",
    paperSession: "may_june",
    paperStatus: "draft",
    documentKind: "theory",
    documentRole: null,
    questionsAttachedToPaper: true,
    hasPaperLink: true,
    extractedAt: "2026-10-12T08:00:00.000Z",
    progress: { total: 10, saved: 10, skipped: 0, ready: 0, needs: 0 },
    summary: {},
    rejectionCode: null,
    createdAt: "2026-10-12T08:00:00.000Z",
    updatedAt: "2026-10-12T08:00:00.000Z",
  }),
  row({
    id: review,
    status: "in_review",
    sourceFilename: "2021 Social Studies Theory.docx",
    sourceBytes: 2048,
    examPaperId: null,
    paperTitle: null,
    paperSubject: "Social Studies",
    paperYear: 2021,
    paperType: "theory",
    paperSession: null,
    paperStatus: null,
    documentKind: "theory",
    documentRole: null,
    questionsAttachedToPaper: false,
    hasPaperLink: false,
    extractedAt: "2026-10-12T09:00:00.000Z",
    progress: { total: 8, saved: 4, skipped: 0, ready: 0, needs: 4 },
    summary: {},
    rejectionCode: null,
    createdAt: "2026-10-12T09:00:00.000Z",
    updatedAt: "2026-10-12T09:00:00.000Z",
  }),
  row({
    id: failed,
    status: "failed",
    sourceFilename: "scan-upload.docx",
    sourceBytes: 1024,
    examPaperId: null,
    paperTitle: null,
    paperSubject: null,
    paperYear: null,
    paperType: null,
    paperSession: null,
    paperStatus: null,
    documentKind: null,
    documentRole: null,
    questionsAttachedToPaper: false,
    hasPaperLink: false,
    extractedAt: null,
    progress: { total: 0, saved: 0, skipped: 0, ready: 0, needs: 0 },
    summary: {},
    rejectionCode: "not_docx",
    createdAt: "2026-10-12T10:00:00.000Z",
    updatedAt: "2026-10-12T10:00:00.000Z",
  }),
];

const kept = (itemId: string, number: number, reason: string): ImportRemovalPreview["items"][number] => ({
  itemId,
  sourceNumber: number,
  sequence: number,
  preview: "Protected question",
  questionId: itemId,
  disposition: "remove_item",
  reason,
});

export const DEV_IMPORT_LIST_PREVIEW: Record<string, ImportRemovalPreview> = {
  [completed]: {
    filename: "2022 WASSCE Theory.docx",
    itemCount: 10,
    items: [
      ...Array.from({ length: 8 }, (_, index) => ({
        itemId: `24000000-0000-4000-8000-0000000001${index}`,
        sourceNumber: index + 1,
        sequence: index + 1,
        preview: "Draft question",
        questionId: `24000000-0000-4000-8000-0000000002${index}`,
        disposition: "delete_draft" as const,
        reason: null,
      })),
      kept("24000000-0000-4000-8000-000000000181", 9, "not_draft"),
      kept("24000000-0000-4000-8000-000000000182", 10, "used_in_attempt"),
    ],
  },
};
