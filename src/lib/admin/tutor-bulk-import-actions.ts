"use server";

import { createHash } from "node:crypto";

import { requireAdminPermission } from "@/lib/admin/access";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { tutorActionCode } from "@/lib/tutor/knowledge/action-code.ts";
import {
  abortTutorCurriculumUpload,
  beginTutorCurriculumUpload,
  completeTutorCurriculumUpload,
  curriculumUploadPath,
  extractTutorCurriculumRange,
} from "@/lib/tutor/knowledge/curriculum-commit.ts";
import { tutorCurriculumObjectStore } from "@/lib/tutor/knowledge/curriculum-storage.ts";
import { saveTutorWorkspaceFlow } from "@/lib/tutor/knowledge/desk-flow.ts";
import { parseTutorPdfExtraction } from "@/lib/tutor/knowledge/pdf-extract.ts";
import { commitTutorPdfOriginal } from "@/lib/tutor/knowledge/pdf-commit.ts";
import { TUTOR_MAX_CURRICULUM_BYTES, TUTOR_MAX_ORIGINAL_BYTES, TUTOR_MAX_PDF_PAGES, type TutorResourceKind } from "@/lib/tutor/knowledge/limits.ts";
import { suggestTutorImportMetadata } from "@/lib/tutor/knowledge/import-suggest.ts";
import { tutorBulkPendingRange } from "@/lib/tutor/knowledge/bulk-import.ts";

function sha256(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

function curriculumCall(supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>) {
  return async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await supabase.rpc(fn, args);
    return { data, error: error ? { message: error.message } : null };
  };
}

async function lookupBySha(supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>, contentSha256: string) {
  const { data, error } = await supabase.rpc("admin_lookup_tutor_pdf_by_sha", { p_sha: contentSha256 });
  if (error) {
    const code = tutorActionCode(error.message);
    if (code === "unavailable" || code === "generic" || code === "invalid") return null;
    return null;
  }
  if (!data || typeof data !== "object") return null;
  const row = data as {
    kind?: unknown;
    originalId?: unknown;
    curriculumFileId?: unknown;
    sourceId?: unknown;
    pageCount?: unknown;
    rangeStart?: unknown;
    rangeEnd?: unknown;
    contentSha256?: unknown;
  };
  if (row.kind === "absent") return { kind: "absent" as const, contentSha256 };
  if (row.kind === "original" && typeof row.originalId === "string") {
    return {
      kind: "original" as const,
      originalId: row.originalId,
      curriculumFileId: typeof row.curriculumFileId === "string" ? row.curriculumFileId : null,
      sourceId: typeof row.sourceId === "string" ? row.sourceId : null,
      pageCount: typeof row.pageCount === "number" ? row.pageCount : null,
      rangeStart: typeof row.rangeStart === "number" ? row.rangeStart : null,
      rangeEnd: typeof row.rangeEnd === "number" ? row.rangeEnd : null,
      contentSha256,
    };
  }
  if (row.kind === "curriculum" && typeof row.curriculumFileId === "string") {
    return {
      kind: "curriculum" as const,
      originalId: null,
      curriculumFileId: row.curriculumFileId,
      sourceId: null,
      pageCount: typeof row.pageCount === "number" ? row.pageCount : null,
      rangeStart: null,
      rangeEnd: null,
      contentSha256,
    };
  }
  return null;
}

export type TutorBulkStageResult =
  | {
      status: "ok";
      contentSha256: string;
      originalId: string | null;
      curriculumFileId: string | null;
      sourceId: string | null;
      pageCount: number | null;
      extractedPageStart: number | null;
      extractedPageEnd: number | null;
      pendingPageStart: number | null;
      pendingPageEnd: number | null;
      identicalReuse: boolean;
      incomplete: boolean;
      suggestion: ReturnType<typeof suggestTutorImportMetadata>;
    }
  | { status: "error"; code: string; contentSha256?: string };

/** Stages one PDF. Large files use private storage; small files use the sealed original path. */
export async function stageTutorBulkPdfAction(formData: FormData): Promise<TutorBulkStageResult> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error", code: "forbidden" };
  const file = formData.get("file");
  if (!(file instanceof File) || !/\.pdf$/i.test(file.name)) return { status: "error", code: "invalid" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength < 1) return { status: "error", code: "invalid" };
  if (bytes.byteLength > TUTOR_MAX_CURRICULUM_BYTES) return { status: "error", code: "curriculum_too_large" };
  const contentSha256 = sha256(bytes);
  const supabase = await createSupabaseServerClient();
  const existing = await lookupBySha(supabase, contentSha256);
  if (existing && existing.kind !== "absent") {
    const pageCount = existing.pageCount;
    const extractedEnd = existing.rangeEnd;
    const pending = pageCount && extractedEnd ? tutorBulkPendingRange(pageCount, extractedEnd) : pageCount && pageCount > TUTOR_MAX_PDF_PAGES
      ? tutorBulkPendingRange(pageCount, 0)
      : null;
    return {
      status: "ok",
      contentSha256,
      originalId: existing.originalId,
      curriculumFileId: existing.curriculumFileId,
      sourceId: existing.sourceId,
      pageCount,
      extractedPageStart: existing.rangeStart,
      extractedPageEnd: existing.rangeEnd,
      pendingPageStart: pending?.start ?? null,
      pendingPageEnd: pending?.end ?? null,
      identicalReuse: true,
      incomplete: Boolean(pending) || (existing.kind === "curriculum" && !existing.originalId),
      suggestion: suggestTutorImportMetadata(file.name),
    };
  }

  if (bytes.byteLength <= TUTOR_MAX_ORIGINAL_BYTES) {
    try {
      const committed = await commitTutorPdfOriginal({
        permitted: true,
        filename: file.name,
        bytes,
        secret: process.env.TUTOR_PDF_EXTRACTION_SEAL?.trim() ?? "",
        call: async (fn, args) => {
          const { data, error } = await supabase.rpc(fn, args);
          return { data, error: error ? { message: error.message } : null };
        },
      });
      if (!committed.ok) {
        console.error("[tutor-bulk-import]", JSON.stringify({
          stage: "original-extract",
          code: committed.code,
          bytes: bytes.byteLength,
          contentSha256,
          filename: file.name.slice(0, 180),
        }));
        return { status: "error", code: committed.code, contentSha256 };
      }
      const parsed = parseTutorPdfExtraction(committed.extractionText);
      const pageCount = parsed.sections.reduce((max, section) => Math.max(max, section.pageEnd ?? section.pageStart ?? 0), 0) || null;
      const suggestion = suggestTutorImportMetadata(file.name, committed.extractionText);
      await saveTutorWorkspaceFlow(curriculumCall(supabase), {
        originalId: committed.originalId,
        documentTitle: suggestion.title,
        subjectId: "",
        resourceKind: "",
        countryCode: suggestion.countryCode,
        curriculumCode: suggestion.curriculumCode,
        levelCode: suggestion.levelCode,
        languageCode: suggestion.languageCode,
        provenanceLabel: "",
        provenanceNote: "",
        sourceUri: "",
        sections: parsed.sections,
        expectedRevision: null,
      });
      return {
        status: "ok",
        contentSha256,
        originalId: committed.originalId,
        curriculumFileId: null,
        sourceId: null,
        pageCount,
        extractedPageStart: pageCount ? 1 : null,
        extractedPageEnd: pageCount,
        pendingPageStart: null,
        pendingPageEnd: null,
        identicalReuse: false,
        incomplete: false,
        suggestion,
      };
    } catch (error) {
      if (error && typeof error === "object" && "digest" in error) throw error;
      console.error("[tutor-bulk-import]", JSON.stringify({ stage: "original", message: error instanceof Error ? error.message : "failed" }));
      return { status: "error", code: "generic", contentSha256 };
    }
  }

  return { status: "error", code: "invalid", contentSha256 };
}

/** Reserves a curriculum upload for one oversized PDF in the bulk queue. */
export async function beginTutorBulkCurriculumAction(filename: string, byteSize: number, contentSha256: string) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  if (!/^[a-f0-9]{64}$/i.test(contentSha256)) return { status: "error" as const, code: "invalid" };
  if (byteSize <= TUTOR_MAX_ORIGINAL_BYTES || byteSize > TUTOR_MAX_CURRICULUM_BYTES) {
    return { status: "error" as const, code: byteSize > TUTOR_MAX_CURRICULUM_BYTES ? "curriculum_too_large" : "invalid" };
  }
  const supabase = await createSupabaseServerClient();
  const existing = await lookupBySha(supabase, contentSha256.toLowerCase());
  if (existing?.kind === "curriculum" || existing?.kind === "original") {
    return {
      status: "reuse" as const,
      contentSha256: contentSha256.toLowerCase(),
      originalId: existing.originalId,
      curriculumFileId: existing.curriculumFileId,
      sourceId: existing.sourceId,
      pageCount: existing.pageCount,
      identicalReuse: true,
    };
  }
  const begun = await beginTutorCurriculumUpload({
    permitted: true,
    filename,
    byteSize,
    store: tutorCurriculumObjectStore(),
    call: curriculumCall(supabase),
  });
  if (!begun.ok) return { status: "error" as const, code: begun.code };
  return {
    status: "ok" as const,
    fileId: begun.fileId,
    storagePath: begun.uploadPath,
    token: begun.token,
    contentSha256: contentSha256.toLowerCase(),
  };
}

export async function completeTutorBulkCurriculumAction(fileId: string, filename: string) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  const supabase = await createSupabaseServerClient();
  const store = tutorCurriculumObjectStore();
  const call = curriculumCall(supabase);
  try {
    const completed = await completeTutorCurriculumUpload({
      permitted: true,
      fileId,
      secret: process.env.TUTOR_PDF_EXTRACTION_SEAL?.trim() ?? "",
      store,
      call,
    });
    if (!completed.ok) return { status: "error" as const, code: completed.code };
    const read = await supabase.rpc("admin_read_tutor_curriculum_file", { p_file_id: completed.fileId });
    const row = read.data && typeof read.data === "object" ? (read.data as { pageCount?: unknown; contentSha256?: unknown }) : null;
    const pageCount = typeof row?.pageCount === "number" ? row.pageCount : null;
    const contentSha256 = typeof row?.contentSha256 === "string" ? row.contentSha256 : null;
    if (!pageCount || !contentSha256) return { status: "error" as const, code: "generic" };

    const firstEnd = Math.min(pageCount, TUTOR_MAX_PDF_PAGES);
    const extracted = await extractTutorCurriculumRange({
      permitted: true,
      fileId: completed.fileId,
      pageStart: 1,
      pageEnd: firstEnd,
      sha256: contentSha256,
      secret: process.env.TUTOR_PDF_EXTRACTION_SEAL?.trim() ?? "",
      store,
      call,
      pageCount,
    });
    if (!extracted.ok) {
      const pending = tutorBulkPendingRange(pageCount, 0);
      return {
        status: "ok" as const,
        contentSha256,
        originalId: null,
        curriculumFileId: completed.fileId,
        sourceId: null,
        pageCount,
        extractedPageStart: null,
        extractedPageEnd: null,
        pendingPageStart: pending?.start ?? 1,
        pendingPageEnd: pending?.end ?? Math.min(pageCount, TUTOR_MAX_PDF_PAGES),
        identicalReuse: false,
        incomplete: true,
        suggestion: suggestTutorImportMetadata(filename),
      };
    }

    const original = await supabase.rpc("admin_read_tutor_original", { p_original_id: extracted.originalId });
    const text = original.data && typeof original.data === "object" && typeof (original.data as { text?: unknown }).text === "string"
      ? (original.data as { text: string }).text
      : "";
    const suggestion = suggestTutorImportMetadata(filename, text);
    const parsed = parseTutorPdfExtraction(text);
    await saveTutorWorkspaceFlow(call, {
      originalId: extracted.originalId,
      documentTitle: suggestion.title,
      subjectId: "",
      resourceKind: "",
      countryCode: suggestion.countryCode,
      curriculumCode: suggestion.curriculumCode,
      levelCode: suggestion.levelCode,
      languageCode: suggestion.languageCode,
      provenanceLabel: "",
      provenanceNote: pageCount > firstEnd ? `Incomplete extraction: pages 1–${firstEnd} of ${pageCount}. Pending ${firstEnd + 1}–${pageCount}.` : "",
      sourceUri: "",
      sections: parsed.sections,
      expectedRevision: null,
    });
    const pending = tutorBulkPendingRange(pageCount, firstEnd);
    return {
      status: "ok" as const,
      contentSha256,
      originalId: extracted.originalId,
      curriculumFileId: completed.fileId,
      sourceId: null,
      pageCount,
      extractedPageStart: 1,
      extractedPageEnd: firstEnd,
      pendingPageStart: pending?.start ?? null,
      pendingPageEnd: pending?.end ?? null,
      identicalReuse: false,
      incomplete: Boolean(pending),
      suggestion,
    };
  } catch (error) {
    console.error("[tutor-bulk-import]", JSON.stringify({ stage: "curriculum", message: error instanceof Error ? error.message : "failed" }));
    return { status: "error" as const, code: "generic" };
  }
}

export async function abortTutorBulkCurriculumAction(fileId: string) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  const supabase = await createSupabaseServerClient();
  const aborted = await abortTutorCurriculumUpload({
    fileId,
    store: tutorCurriculumObjectStore(),
    call: curriculumCall(supabase),
  });
  return aborted.ok ? { status: "ok" as const } : { status: "error" as const, code: aborted.code };
}

/** Re-signs a still-pending private upload so the client can resume without creating a duplicate reservation. */
export async function resignTutorBulkCurriculumAction(fileId: string) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" as const };
  if (!/^[0-9a-f-]{36}$/i.test(fileId)) return { status: "error" as const, code: "invalid" as const };
  const supabase = await createSupabaseServerClient();
  const state = await supabase.rpc("admin_read_tutor_curriculum_upload_state", { p_file_id: fileId });
  if (state.error) return { status: "error" as const, code: tutorActionCode(state.error.message) };
  const status = state.data && typeof state.data === "object" ? (state.data as { status?: unknown }).status : null;
  if (status === "ready") {
    return { status: "ready" as const, fileId };
  }
  if (status !== "pending") return { status: "error" as const, code: "busy" as const };
  const store = tutorCurriculumObjectStore();
  const uploadPath = curriculumUploadPath(fileId);
  const existing = await store.get(uploadPath);
  if (existing && existing.byteLength > 0) {
    return { status: "uploaded" as const, fileId };
  }
  const signed = await store.sign(uploadPath);
  if (!signed) return { status: "error" as const, code: "unavailable" as const };
  return { status: "ok" as const, fileId, storagePath: uploadPath, token: signed.token };
}

export async function saveTutorBulkWorkspaceAction(input: {
  originalId: string;
  documentTitle: string;
  subjectId: string;
  resourceKind: TutorResourceKind | "";
  countryCode: string;
  curriculumCode: string;
  levelCode: string;
  languageCode: string;
  provenanceLabel: string;
  provenanceNote: string;
  expectedRevision: string | null;
  metadataConfirmed: boolean;
}) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  if (!input.metadataConfirmed) return { status: "error" as const, code: "review" };
  const supabase = await createSupabaseServerClient();
  const original = await supabase.rpc("admin_read_tutor_original", { p_original_id: input.originalId });
  if (original.error) return { status: "error" as const, code: tutorActionCode(original.error.message) };
  const text = original.data && typeof original.data === "object" && typeof (original.data as { text?: unknown }).text === "string"
    ? (original.data as { text: string }).text
    : "";
  const sections = parseTutorPdfExtraction(text).sections;
  const workspace = await supabase.rpc("admin_read_tutor_workspace", { p_original_id: input.originalId });
  const loaded = workspace.data && typeof workspace.data === "object" && typeof (workspace.data as { contentSha256?: unknown }).contentSha256 === "string"
    ? (workspace.data as { contentSha256: string }).contentSha256
    : null;
  return saveTutorWorkspaceFlow(curriculumCall(supabase), {
    originalId: input.originalId,
    documentTitle: input.documentTitle,
    subjectId: input.subjectId,
    resourceKind: input.resourceKind,
    countryCode: input.countryCode,
    curriculumCode: input.curriculumCode,
    levelCode: input.levelCode,
    languageCode: input.languageCode,
    provenanceLabel: input.provenanceLabel,
    provenanceNote: input.provenanceNote,
    sourceUri: "",
    sections,
    expectedRevision: input.expectedRevision ?? loaded,
  });
}

export async function lookupTutorBulkPdfAction(contentSha256: string) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  if (!/^[a-f0-9]{64}$/i.test(contentSha256)) return { status: "error" as const, code: "invalid" };
  const supabase = await createSupabaseServerClient();
  const found = await lookupBySha(supabase, contentSha256.toLowerCase());
  if (!found || found.kind === "absent") return { status: "ok" as const, kind: "absent" as const, contentSha256: contentSha256.toLowerCase() };
  return { status: "ok" as const, ...found };
}

/** Revalidates remembered queue IDs for the signed-in admin. Dropped or foreign rows are rejected. */
export async function revalidateTutorBulkImportItemAction(input: {
  originalId?: string | null;
  curriculumFileId?: string | null;
  contentSha256?: string | null;
}) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" as const };
  const originalId = typeof input.originalId === "string" && /^[0-9a-f-]{36}$/i.test(input.originalId) ? input.originalId : null;
  const curriculumFileId = typeof input.curriculumFileId === "string" && /^[0-9a-f-]{36}$/i.test(input.curriculumFileId)
    ? input.curriculumFileId
    : null;
  const contentSha256 = typeof input.contentSha256 === "string" && /^[a-f0-9]{64}$/i.test(input.contentSha256)
    ? input.contentSha256.toLowerCase()
    : null;
  if (!originalId && !curriculumFileId) return { status: "error" as const, code: "invalid" as const };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_revalidate_tutor_import_item", {
    p_original_id: originalId,
    p_curriculum_file_id: curriculumFileId,
    p_content_sha256: contentSha256,
  });
  if (error) return { status: "error" as const, code: tutorActionCode(error.message) };
  if (!data || typeof data !== "object") return { status: "error" as const, code: "generic" as const };
  const row = data as {
    ok?: unknown;
    code?: unknown;
    kind?: unknown;
    originalId?: unknown;
    curriculumFileId?: unknown;
    sourceId?: unknown;
    contentSha256?: unknown;
    pageCount?: unknown;
    rangeStart?: unknown;
    rangeEnd?: unknown;
    extractionNotes?: unknown;
  };
  if (row.ok !== true) {
    return { status: "error" as const, code: typeof row.code === "string" ? row.code : "not_found" };
  }
  const notes = Array.isArray(row.extractionNotes)
    ? row.extractionNotes.filter((note): note is string => typeof note === "string")
    : [];
  return {
    status: "ok" as const,
    kind: row.kind === "curriculum" ? "curriculum" as const : "original" as const,
    originalId: typeof row.originalId === "string" ? row.originalId : null,
    curriculumFileId: typeof row.curriculumFileId === "string" ? row.curriculumFileId : null,
    sourceId: typeof row.sourceId === "string" ? row.sourceId : null,
    contentSha256: typeof row.contentSha256 === "string" ? row.contentSha256 : contentSha256,
    pageCount: typeof row.pageCount === "number" ? row.pageCount : null,
    rangeStart: typeof row.rangeStart === "number" ? row.rangeStart : null,
    rangeEnd: typeof row.rangeEnd === "number" ? row.rangeEnd : null,
    extractionNotes: notes,
  };
}
