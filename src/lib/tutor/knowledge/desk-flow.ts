import { tutorActionCode } from "./action-code.ts";
import { parseApprovedTutorSections } from "./desk-parse.ts";
import type { TutorResourceKind } from "./limits.ts";
import { previewTutorMatches } from "./preview.ts";
import type { TutorRetrievalRequest } from "./types.ts";
import { validateTutorDraft, validateTutorRetrievalRequest } from "./validate.ts";

const SEARCH_LOG = "[tutor-source-search]";

function resourceKindOf(input: unknown): TutorResourceKind | "" {
  const row = input && typeof input === "object" ? (input as Record<string, unknown>) : null;
  const kind = typeof row?.resourceKind === "string" ? row.resourceKind : "";
  return kind === "syllabus_objective"
    || kind === "teaching_explanation"
    || kind === "exercise"
    || kind === "answer_key"
    || kind === "marking_scheme"
    ? kind
    : "";
}

/** Keeps the opened source's material type. A request without one still searches the whole scope. */
export function tutorPreviewDocuments<T extends { resourceKind: string }>(documents: readonly T[], resourceKind: string) {
  if (
    resourceKind !== "syllabus_objective"
    && resourceKind !== "teaching_explanation"
    && resourceKind !== "exercise"
    && resourceKind !== "answer_key"
    && resourceKind !== "marking_scheme"
  ) {
    return [...documents];
  }
  return documents.filter((document) => document.resourceKind === resourceKind);
}

function logSearchFailure(code: string, detail: string) {
  console.error(SEARCH_LOG, code, detail);
}

/** The database call made by the tutor desk actions after the permission check. */
export type TutorDeskRpc = (
  fn: string,
  args: Record<string, unknown>,
) => Promise<{ data: unknown; error: { message: string } | null }>;

function blankToNull(value: unknown) {
  if (typeof value !== "string") return value ?? null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function savedDraft(value: unknown) {
  const row = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  if (
    !row ||
    typeof row.sourceId !== "string" ||
    typeof row.versionId !== "string" ||
    typeof row.versionNumber !== "number" ||
    typeof row.contentSha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(row.contentSha256)
  ) {
    return null;
  }
  return {
    sourceId: row.sourceId,
    versionId: row.versionId,
    versionNumber: row.versionNumber,
    contentSha256: row.contentSha256,
  };
}

/** Saves an incomplete draft on a staged file. Sections are whatever the admin submitted. */
export async function saveTutorWorkspaceFlow(rpc: TutorDeskRpc, input: unknown) {
  const row = input && typeof input === "object" ? (input as Record<string, unknown>) : null;
  const originalId = typeof row?.originalId === "string" ? row.originalId : "";
  if (!/^[0-9a-f-]{36}$/i.test(originalId)) return { status: "error" as const, code: "invalid" };
  const { data, error } = await rpc("admin_save_tutor_workspace", {
    p_original_id: originalId,
    p_document_title: typeof row?.documentTitle === "string" ? row.documentTitle : "",
    p_subject_id: blankToNull(row?.subjectId),
    p_resource_kind: blankToNull(row?.resourceKind),
    p_country_code: blankToNull(row?.countryCode),
    p_curriculum_code: blankToNull(row?.curriculumCode),
    p_level_code: blankToNull(row?.levelCode),
    p_language_code: blankToNull(row?.languageCode),
    p_provenance_label: blankToNull(row?.provenanceLabel),
    p_provenance_note: blankToNull(row?.provenanceNote),
    p_source_uri: blankToNull(row?.sourceUri),
    p_sections: Array.isArray(row?.sections) ? row.sections : [],
    p_expected_revision: blankToNull(row?.expectedRevision),
  });
  if (error) return { status: "error" as const, code: tutorActionCode(error.message) };
  const saved = data && typeof data === "object" ? (data as { contentSha256?: unknown }) : null;
  const contentSha256 = typeof saved?.contentSha256 === "string" ? saved.contentSha256 : "";
  if (!/^[a-f0-9]{64}$/.test(contentSha256)) return { status: "error" as const, code: "generic" };
  return { status: "ok" as const, contentSha256, stored: "workspace" as const };
}

/**
 * Turns a reviewed staged file into a real draft and links that file.
 * The database checks the workspace revision and rolls the link back if the draft save fails.
 */
export async function convertTutorWorkspaceFlow(rpc: TutorDeskRpc, input: unknown, originalId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(originalId)) return { status: "error" as const, code: "invalid", linked: false as const };
  const parsed = validateTutorDraft(input);
  if (!parsed.ok) return { status: "error" as const, code: parsed.code, linked: false as const };
  const draft = parsed.value;
  const { data, error } = await rpc("admin_convert_tutor_workspace", {
    p_original_id: originalId,
    p_document_title: draft.documentTitle,
    p_subject_id: draft.subjectId,
    p_resource_kind: draft.resourceKind,
    p_country_code: draft.countryCode,
    p_curriculum_code: draft.curriculumCode,
    p_level_code: draft.levelCode,
    p_language_code: draft.languageCode,
    p_provenance_label: draft.provenanceLabel,
    p_provenance_note: draft.provenanceNote,
    p_source_uri: draft.sourceUri,
    p_sections: draft.sections,
    p_expected_revision: draft.expectedRevision,
  });
  if (error) return { status: "error" as const, code: tutorActionCode(error.message), linked: false as const };
  const saved = savedDraft(data);
  if (!saved) return { status: "error" as const, code: "generic", linked: false as const };
  return { status: "ok" as const, ...saved, linked: true as const };
}

/**
 * Stores the submitted draft on the staged file, then converts that exact revision.
 * The database refuses conversion when the workspace row differs or its extraction
 * has not been saved. Writing the submitted draft first is what lets one complete save finish.
 */
export async function promoteTutorWorkspaceFlow(rpc: TutorDeskRpc, input: unknown, originalId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(originalId)) return { status: "error" as const, code: "invalid", linked: false as const };
  const parsed = validateTutorDraft(input);
  if (!parsed.ok) return { status: "error" as const, code: parsed.code, linked: false as const };
  const draft = parsed.value;

  // Always save against the live workspace revision. A stale client hash (common after
  // restore/seed) must not block promote; concurrent writes still fail the row lock check.
  const live = await rpc("admin_read_tutor_workspace", { p_original_id: originalId });
  const liveRevision = live.data && typeof live.data === "object"
    && typeof (live.data as { contentSha256?: unknown }).contentSha256 === "string"
    && /^[a-f0-9]{64}$/.test((live.data as { contentSha256: string }).contentSha256)
    ? (live.data as { contentSha256: string }).contentSha256
    : null;
  const expectedRevision = liveRevision
    ?? (draft.expectedRevision && /^[a-f0-9]{64}$/.test(draft.expectedRevision) ? draft.expectedRevision : null);

  let stored = await saveTutorWorkspaceFlow(rpc, {
    originalId,
    documentTitle: draft.documentTitle,
    subjectId: draft.subjectId,
    resourceKind: draft.resourceKind,
    countryCode: draft.countryCode,
    curriculumCode: draft.curriculumCode,
    levelCode: draft.levelCode,
    languageCode: draft.languageCode,
    provenanceLabel: draft.provenanceLabel,
    provenanceNote: draft.provenanceNote,
    sourceUri: draft.sourceUri,
    sections: draft.sections,
    expectedRevision,
  });
  if (stored.status !== "ok" && stored.code === "stale") {
    const refreshed = await rpc("admin_read_tutor_workspace", { p_original_id: originalId });
    const retryRevision = refreshed.data && typeof refreshed.data === "object"
      && typeof (refreshed.data as { contentSha256?: unknown }).contentSha256 === "string"
      ? (refreshed.data as { contentSha256: string }).contentSha256
      : null;
    if (retryRevision && retryRevision !== expectedRevision) {
      stored = await saveTutorWorkspaceFlow(rpc, {
        originalId,
        documentTitle: draft.documentTitle,
        subjectId: draft.subjectId,
        resourceKind: draft.resourceKind,
        countryCode: draft.countryCode,
        curriculumCode: draft.curriculumCode,
        levelCode: draft.levelCode,
        languageCode: draft.languageCode,
        provenanceLabel: draft.provenanceLabel,
        provenanceNote: draft.provenanceNote,
        sourceUri: draft.sourceUri,
        sections: draft.sections,
        expectedRevision: retryRevision,
      });
    }
  }
  if (stored.status !== "ok") {
    return {
      status: "error" as const,
      code: stored.code,
      linked: false as const,
      workspaceRevision: liveRevision ?? undefined,
    };
  }

  // Convert must use the revision returned by the save that just succeeded.
  let converted = await convertTutorWorkspaceFlow(
    rpc,
    { ...draft, sourceId: null, expectedRevision: stored.contentSha256 },
    originalId,
  );
  if (converted.status !== "ok" && converted.code === "stale") {
    // Rare race after save: reload the canonical workspace payload and convert that exact row.
    const again = await rpc("admin_read_tutor_workspace", { p_original_id: originalId });
    const row = again.data && typeof again.data === "object" ? again.data as Record<string, unknown> : null;
    const againRevision = typeof row?.contentSha256 === "string" && /^[a-f0-9]{64}$/.test(row.contentSha256)
      ? row.contentSha256
      : null;
    if (againRevision) {
      converted = await convertTutorWorkspaceFlow(
        rpc,
        {
          sourceId: null,
          documentTitle: typeof row?.documentTitle === "string" ? row.documentTitle : draft.documentTitle,
          subjectId: typeof row?.subjectId === "string" ? row.subjectId : draft.subjectId,
          resourceKind: typeof row?.resourceKind === "string" ? row.resourceKind : draft.resourceKind,
          countryCode: typeof row?.countryCode === "string" ? row.countryCode : draft.countryCode,
          curriculumCode: typeof row?.curriculumCode === "string" ? row.curriculumCode : draft.curriculumCode,
          levelCode: typeof row?.levelCode === "string" ? row.levelCode : draft.levelCode,
          languageCode: typeof row?.languageCode === "string" ? row.languageCode : draft.languageCode,
          provenanceLabel: typeof row?.provenanceLabel === "string" ? row.provenanceLabel : draft.provenanceLabel,
          provenanceNote: typeof row?.provenanceNote === "string" ? row.provenanceNote : draft.provenanceNote,
          sourceUri: typeof row?.sourceUri === "string" ? row.sourceUri : draft.sourceUri,
          sections: Array.isArray(row?.sections) ? row.sections : draft.sections,
          expectedRevision: againRevision,
          acceptedPartialExtraction: draft.acceptedPartialExtraction,
        },
        originalId,
      );
    }
  }
  if (converted.status !== "ok") {
    return {
      status: "error" as const,
      code: converted.code,
      linked: false as const,
      workspaceRevision: stored.contentSha256,
    };
  }
  return converted;
}

/** Lists approved sections and previews word overlap. An empty library is an empty result. */
export async function previewTutorDeskFlow(rpc: TutorDeskRpc, input: unknown) {
  const parsed = validateTutorRetrievalRequest(input);
  if (!parsed.ok) return { status: "error" as const, code: parsed.code };
  const request: TutorRetrievalRequest = parsed.value;
  const resourceKind = resourceKindOf(input);
  let data: unknown;
  let error: { message: string } | null;
  try {
    const listed = await rpc("admin_list_approved_tutor_sections", {
      p_country_code: request.countryCode,
      p_curriculum_code: request.curriculumCode,
      p_subject_id: request.subjectId,
      p_level_code: request.levelCode,
      p_language_code: request.languageCode,
    });
    data = listed.data;
    error = listed.error;
  } catch (caught) {
    const detail = caught instanceof Error ? caught.message : "search request failed";
    logSearchFailure("generic", detail);
    return { status: "error" as const, code: "generic" };
  }
  if (error) {
    const code = tutorActionCode(error.message);
    logSearchFailure(code, error.message);
    return { status: "error" as const, code };
  }
  const sections = parseApprovedTutorSections(data);
  if (!sections) {
    logSearchFailure("generic", "approved sections response could not be read");
    return { status: "error" as const, code: "generic" };
  }
  const documents = tutorPreviewDocuments(sections.documents, resourceKind);
  return {
    status: "ok" as const,
    preview: previewTutorMatches(documents, request),
    approvedCount: documents.length,
    omitted: sections.omitted,
  };
}
