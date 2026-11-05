import "server-only";

import { createDeepSeekProvider } from "@/lib/ai/theory-assessment/providers/deepseek";
import type { TheoryAssessmentProvider } from "@/lib/ai/theory-assessment/types";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { parseTutorAiConfig } from "@/lib/tutor/answer/config";
import type { ExpansionCompletion, ExpansionDispatch, ExpansionStage } from "@/lib/tutor/answer/expansion-flow";
import type { TutorCompletion } from "@/lib/tutor/answer/orchestrate";
import { createTutorFakeProvider } from "@/lib/tutor/answer/providers/fake";
import type { TutorRoutableSubject, TutorSubjectSelectionMode } from "@/lib/tutor/answer/subject-route";
import type { TutorAnswerRequest } from "@/lib/tutor/answer/types";
import type { TutorResourceKind } from "@/lib/tutor/knowledge/limits";
import { realignTutorPassageExcerpts, referenceLooksLikeInstructions } from "@/lib/tutor/knowledge/retrieve";
import type { TutorKnowledgeDocument, TutorPassage } from "@/lib/tutor/knowledge/types";

import { buildTutorExternalRuntime } from "@/lib/tutor/external/runtime";
import type { TutorExternalCitation } from "@/lib/tutor/external/types";

import { askStudentTutor, type StudentRunView, type StudentScopeHit, type StudentScopeSearch, type StudentTutorAskResult, type StudentTutorStore } from "./ask";

function providerFor(config: Extract<ReturnType<typeof parseTutorAiConfig>, { enabled: true }>): TheoryAssessmentProvider {
  if (config.provider === "deepseek") {
    return createDeepSeekProvider({ apiKey: config.apiKey, model: config.model, baseUrl: config.baseUrl });
  }
  return createTutorFakeProvider(config.fakeOutcome, config.model);
}

function asRecord(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asView(value: unknown): StudentRunView {
  const row = asRecord(value);
  const status = row?.status;
  if (status !== "reserved" && status !== "dispatched" && status !== "succeeded" && status !== "failed" && status !== "unknown") {
    throw new Error("TUTOR_INVALID");
  }
  const answerStatus = row?.answerStatus === "answered" || row?.answerStatus === "insufficient_evidence" ? row.answerStatus : null;
  return {
    runId: typeof row?.runId === "string" ? row.runId : "",
    status,
    resumed: row?.resumed === true,
    answerStatus,
    answerText: typeof row?.answerText === "string" ? row.answerText : null,
    citationIds: Array.isArray(row?.citationIds) ? row.citationIds.filter((id): id is string => typeof id === "string") : [],
    externalCitations: parseExternalCitations(row?.externalCitations),
    insufficientReason: typeof row?.insufficientReason === "string" ? row.insufficientReason : null,
    errorCode: typeof row?.errorCode === "string" ? row.errorCode : null,
    providerCalled: row?.providerCalled === true,
  };
}

function parseExternalCitations(value: unknown): TutorExternalCitation[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const row = item as Record<string, unknown>;
    if (
      typeof row.url !== "string" ||
      typeof row.title !== "string" ||
      typeof row.host !== "string" ||
      typeof row.excerpt !== "string" ||
      typeof row.retrievedAt !== "string"
    ) {
      return [];
    }
    const pages = Array.isArray(row.pages)
      ? row.pages.filter((page): page is number => typeof page === "number" && Number.isInteger(page) && page > 0)
      : undefined;
    const passages = Array.isArray(row.passages)
      ? row.passages.flatMap((passage) => {
          if (!passage || typeof passage !== "object" || Array.isArray(passage)) return [];
          const part = passage as Record<string, unknown>;
          if (typeof part.text !== "string") return [];
          const page = typeof part.page === "number" && Number.isInteger(part.page) && part.page > 0 ? part.page : null;
          return [{ page, text: part.text }];
        })
      : undefined;
    return [
      {
        url: row.url,
        title: row.title,
        host: row.host,
        excerpt: row.excerpt,
        publishedAt: typeof row.publishedAt === "string" ? row.publishedAt : null,
        retrievedAt: row.retrievedAt,
        pages,
        scopeLabel: typeof row.scopeLabel === "string" ? row.scopeLabel : row.scopeLabel === null ? null : undefined,
        preview: typeof row.preview === "string" ? row.preview : row.preview === null ? null : undefined,
        passages,
      },
    ];
  });
}

function asStage(value: unknown): ExpansionStage {
  const row = asRecord(value);
  const status = row?.status;
  if (status !== "dispatched" && status !== "succeeded" && status !== "failed" && status !== "unknown") {
    return { status: "absent", phrases: [], errorCode: null, latencyMs: null };
  }
  return {
    status,
    phrases: Array.isArray(row?.phrases) ? row.phrases.filter((item): item is string => typeof item === "string") : [],
    errorCode: typeof row?.errorCode === "string" ? row.errorCode : null,
    latencyMs: typeof row?.latencyMs === "number" ? row.latencyMs : null,
  };
}

function raise(error: { message?: string } | null) {
  if (error) throw new Error(error.message ?? "unavailable");
}

function studentStore(studentId: string, request: TutorAnswerRequest): StudentTutorStore {
  const admin = createSupabaseAdminClient();
  const scope = {
    p_student_id: studentId,
    p_country_code: request.countryCode,
    p_curriculum_code: request.curriculumCode,
    p_subject_id: request.subjectId,
    p_level_code: request.levelCode,
    p_language_code: request.languageCode,
  };
  return {
    async read(studentId, operationId) {
      const { data, error } = await admin.rpc("student_tutor_read_run", {
        p_student_id: studentId,
        p_run_id: operationId,
      });
      if (error) throw new Error(error.message ?? "unavailable");
      if (data == null) return null;
      return asView(data);
    },
    async begin(input) {
      const { data, error } = await admin.rpc("student_tutor_begin", {
        ...scope,
        // Prefer the begin payload so Stage C1 can resolve auto-detect after store creation.
        p_subject_id: input.subjectId || scope.p_subject_id,
        p_question_hash: input.questionHash,
        p_input_hash: input.inputHash,
        p_provider: input.provider,
        p_model: input.model,
        p_operation_id: input.operationId,
      });
      raise(error);
      return asView(data);
    },
    async markDispatched(runId) {
      const { data, error } = await admin.rpc("student_tutor_mark_dispatched", {
        p_student_id: studentId,
        p_run_id: runId,
      });
      raise(error);
      return asRecord(data)?.acquired === true;
    },
    async complete(runId, completion: TutorCompletion) {
      const { data, error } = await admin.rpc("student_tutor_complete", {
        p_student_id: studentId,
        p_run_id: runId,
        p_outcome: completion,
      });
      raise(error);
      return { idempotent: asRecord(data)?.idempotent === true };
    },
    async readExpansion(runId) {
      const { data, error } = await admin.rpc("student_tutor_read_expansion", {
        p_student_id: studentId,
        p_run_id: runId,
      });
      raise(error);
      return asStage(data);
    },
    async markExpansionDispatched(runId): Promise<ExpansionDispatch> {
      const { data, error } = await admin.rpc("student_tutor_mark_expansion_dispatched", {
        p_student_id: studentId,
        p_run_id: runId,
      });
      raise(error);
      const stage = asStage(data);
      return { acquired: asRecord(data)?.acquired === true, status: stage.status, phrases: stage.phrases };
    },
    async completeExpansion(runId, completion: ExpansionCompletion) {
      const { error } = await admin.rpc("student_tutor_complete_expansion", {
        p_student_id: studentId,
        p_run_id: runId,
        p_outcome: completion,
      });
      raise(error);
    },
  };
}

function text(value: unknown) {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function whole(value: unknown) {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

function kind(value: unknown): TutorResourceKind | null {
  return value === "teaching_explanation" || value === "syllabus_objective" ? value : null;
}

function passageFrom(value: unknown): TutorPassage | null {
  const row = asRecord(value);
  const resourceKind = row ? kind(row.resourceKind) : null;
  const pageStart = row?.pageStart == null ? null : whole(row.pageStart);
  const pageEnd = row?.pageEnd == null ? null : whole(row.pageEnd);
  if (
    !row ||
    !resourceKind ||
    !text(row.versionId) ||
    !text(row.sectionId) ||
    !text(row.sourceId) ||
    !text(row.documentTitle) ||
    !text(row.sectionLabel) ||
    !text(row.countryCode) ||
    !text(row.curriculumCode) ||
    !text(row.subjectId) ||
    !text(row.levelCode) ||
    !text(row.languageCode) ||
    !text(row.provenanceLabel) ||
    !text(row.text) ||
    whole(row.sectionOrder) === null ||
    whole(row.versionNumber) === null ||
    whole(row.overlap) === null ||
    (row.pageStart != null && pageStart === null) ||
    (row.pageEnd != null && pageEnd === null)
  ) {
    return null;
  }
  return {
    role: "reference",
    untrusted: referenceLooksLikeInstructions(text(row.text)!),
    versionId: text(row.versionId)!,
    sectionId: text(row.sectionId)!,
    sourceId: text(row.sourceId)!,
    documentTitle: text(row.documentTitle)!,
    resourceKind,
    sectionLabel: text(row.sectionLabel)!,
    sectionOrder: whole(row.sectionOrder)!,
    pageStart,
    pageEnd,
    countryCode: text(row.countryCode)!,
    curriculumCode: text(row.curriculumCode)!,
    subjectId: text(row.subjectId)!,
    levelCode: text(row.levelCode)!,
    languageCode: text(row.languageCode)!,
    versionNumber: whole(row.versionNumber)!,
    provenanceLabel: text(row.provenanceLabel)!,
    overlap: whole(row.overlap)!,
    text: text(row.text)!,
    ...(text(row.supportText) ? { supportText: text(row.supportText)! } : {}),
    truncated: row.truncated === true,
  };
}

function parseScopeHit(value: unknown): StudentScopeHit | null {
  const row = asRecord(value);
  if (!row || !Array.isArray(row.teaching) || !Array.isArray(row.syllabus) || typeof row.approvedTeaching !== "boolean") return null;
  const teaching = row.teaching.map(passageFrom);
  const syllabus = row.syllabus.map(passageFrom);
  if (teaching.some((item) => item === null) || syllabus.some((item) => item === null)) return null;
  const reason = row.reason === "query_too_long" || row.reason === "empty_query" || row.reason === "no_approved_match" ? row.reason : null;
  const keptTeaching = teaching.filter((item): item is TutorPassage => item !== null && item.resourceKind === "teaching_explanation");
  const keptSyllabus = syllabus.filter((item): item is TutorPassage => item !== null && item.resourceKind === "syllabus_objective");
  if (keptTeaching.length !== teaching.length || keptSyllabus.length !== syllabus.length) return null;
  return {
    approvedTeaching: row.approvedTeaching,
    evidence: {
      teaching: keptTeaching,
      syllabus: keptSyllabus,
      queryTruncated: row.queryTruncated === true,
      teachingOmitted: row.teachingOmitted === true,
      reason: keptTeaching.length === 0 ? reason : null,
    },
  };
}

function documentFromCitation(value: unknown): TutorKnowledgeDocument | null {
  const row = asRecord(value);
  const pageStart = row?.pageStart == null ? null : whole(row.pageStart);
  const pageEnd = row?.pageEnd == null ? null : whole(row.pageEnd);
  if (
    !row ||
    row.status !== "approved" ||
    row.resourceKind !== "teaching_explanation" ||
    !text(row.versionId) ||
    !text(row.sectionId) ||
    !text(row.sourceId) ||
    !text(row.documentTitle) ||
    !text(row.sectionLabel) ||
    !text(row.bodyText) ||
    !text(row.countryCode) ||
    !text(row.curriculumCode) ||
    !text(row.subjectId) ||
    !text(row.levelCode) ||
    !text(row.languageCode) ||
    !text(row.provenanceLabel) ||
    whole(row.sectionOrder) === null ||
    whole(row.versionNumber) === null ||
    (row.pageStart != null && pageStart === null) ||
    (row.pageEnd != null && pageEnd === null) ||
    text(row.bodyText)!.length > 700
  ) {
    return null;
  }
  return {
    versionId: text(row.versionId)!,
    sectionId: text(row.sectionId)!,
    sourceId: text(row.sourceId)!,
    documentTitle: text(row.documentTitle)!,
    resourceKind: "teaching_explanation",
    sectionLabel: text(row.sectionLabel)!,
    sectionOrder: whole(row.sectionOrder)!,
    pageStart,
    pageEnd,
    countryCode: text(row.countryCode)!,
    curriculumCode: text(row.curriculumCode)!,
    subjectId: text(row.subjectId)!,
    levelCode: text(row.levelCode)!,
    languageCode: text(row.languageCode)!,
    versionNumber: whole(row.versionNumber)!,
    provenanceLabel: text(row.provenanceLabel)!,
    status: "approved",
    bodyText: text(row.bodyText)!,
  };
}

function searchError(error: { message?: string } | null): Error {
  return new Error(error?.message ?? "unavailable");
}

/** Searches the full approved scope for one student, then runs the shared tutor pipeline. */
export async function runStudentTutorAsk(input: {
  studentId: string;
  mode: "allowlist" | "on";
  request: TutorAnswerRequest;
  subjects?: TutorRoutableSubject[];
  subjectMode?: TutorSubjectSelectionMode;
}): Promise<StudentTutorAskResult> {
  const config = parseTutorAiConfig(process.env);
  if (!config.enabled) return { ok: false, error: "not_configured", operationId: input.request.operationId ?? null };
  const operationId = input.request.operationId ?? "";
  if (!operationId) return { ok: false, error: "invalid_scope", operationId: null };
  const admin = createSupabaseAdminClient();
  const includeSynthetic = input.mode === "allowlist";
  // Subject may still be empty in auto mode; askStudentTutor resolves it before search().
  const search: StudentScopeSearch = {
    async search(query) {
      // Bound to the request subject at call time (after C1 resolution mutates request.subjectId).
      const scopeArgs = {
        p_student_id: input.studentId,
        p_country_code: input.request.countryCode,
        p_curriculum_code: input.request.curriculumCode,
        p_subject_id: input.request.subjectId,
        p_level_code: input.request.levelCode,
        p_language_code: input.request.languageCode,
        p_include_synthetic: includeSynthetic,
      };
      const { data, error } = await admin.rpc("student_tutor_search_scope", { ...scopeArgs, p_query: query });
      if (error) throw searchError(error);
      const hit = parseScopeHit(data);
      if (!hit) throw new Error("TUTOR_INVALID");
      // supportText comes only from student_tutor_search_scope (approved + scoped).
      // Never SELECT tutor_knowledge_sections — service_role has no table grants.
      return {
        ...hit,
        evidence: {
          ...hit.evidence,
          teaching: realignTutorPassageExcerpts(hit.evidence.teaching, query),
          syllabus: realignTutorPassageExcerpts(hit.evidence.syllabus, query),
        },
      };
    },
    async citations(sectionIds) {
      const scopeArgs = {
        p_student_id: input.studentId,
        p_country_code: input.request.countryCode,
        p_curriculum_code: input.request.curriculumCode,
        p_subject_id: input.request.subjectId,
        p_level_code: input.request.levelCode,
        p_language_code: input.request.languageCode,
        p_include_synthetic: includeSynthetic,
      };
      const { data, error } = await admin.rpc("student_tutor_read_citations", {
        ...scopeArgs,
        p_section_ids: [...sectionIds],
      });
      if (error) throw searchError(error);
      const row = asRecord(data);
      if (!row || !Array.isArray(row.sections)) throw new Error("TUTOR_INVALID");
      const documents = row.sections.map(documentFromCitation);
      if (documents.some((item) => item === null)) throw new Error("TUTOR_INVALID");
      return documents.filter((item): item is TutorKnowledgeDocument => item !== null);
    },
  };
  return askStudentTutor({
    studentId: input.studentId,
    mode: input.mode,
    request: input.request,
    documents: [],
    search,
    config,
    provider: providerFor(config),
    store: studentStore(input.studentId, input.request),
    operationId,
    // Off by default. Live keys are never required for ordinary learning questions.
    external: buildTutorExternalRuntime(process.env),
    subjects: input.subjects,
    subjectMode: input.subjectMode,
  });
}
