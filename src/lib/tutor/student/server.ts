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

import {
  askStudentTutor,
  studentResultFromRun,
  type StudentRunView,
  type StudentScopeHit,
  type StudentScopeSearch,
  type StudentTutorAskResult,
  type StudentTutorStore,
} from "./ask";
import type {
  TutorAllowanceStatus,
  TutorConversationSummary,
} from "./conversation";
import { createSupabaseTutorConversationStore } from "./supabase-conversation-store";
import type { TutorAnswerResult } from "@/lib/tutor/answer/types";
import { TUTOR_RETRIEVAL_LIMITATIONS } from "@/lib/tutor/knowledge/limits";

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
  conversationId?: string | null;
  parentTurnId?: string | null;
  regenerateAssistantTurnId?: string | null;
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
    // Requires migration 078. Off until STUDENT_TUTOR_CONVERSATIONS=on so current hosts stay C1-safe.
    conversations:
      process.env.STUDENT_TUTOR_CONVERSATIONS === "on" ? createSupabaseTutorConversationStore(admin) : null,
    conversationId: process.env.STUDENT_TUTOR_CONVERSATIONS === "on" ? input.conversationId ?? null : null,
    parentTurnId: process.env.STUDENT_TUTOR_CONVERSATIONS === "on" ? input.parentTurnId ?? null : null,
    regenerateAssistantTurnId:
      process.env.STUDENT_TUTOR_CONVERSATIONS === "on" ? input.regenerateAssistantTurnId ?? null : null,
  });
}

export type StudentTutorConversationEntry = {
  question: string;
  result: TutorAnswerResult;
  /** User turn id for Edit question branching. */
  userTurnId?: string | null;
  /** Oldest seq in this page — used to request earlier history. */
  seq?: number | null;
};

const TUTOR_WORKSPACE_PAGE_TURNS = 16;

/**
 * Loads an owned conversation for the AI Tutor page. Prior answers are restored from
 * persisted turns + runs. Clarification-only handoffs without turns still rely on the
 * client session handoff written by the floating Ask control.
 */
export async function loadStudentTutorConversation(input: {
  studentId: string;
  conversationId: string;
  mode: "allowlist" | "on";
  scope: Pick<TutorAnswerRequest, "countryCode" | "curriculumCode" | "levelCode" | "languageCode">;
  subjects: readonly TutorRoutableSubject[];
  beforeSeq?: number | null;
  limit?: number;
}): Promise<{
  conversationId: string;
  title: string | null;
  entries: StudentTutorConversationEntry[];
  hasMore: boolean;
  oldestSeq: number | null;
} | null> {
  if (process.env.STUDENT_TUTOR_CONVERSATIONS !== "on") return null;
  const admin = createSupabaseAdminClient();
  const store = createSupabaseTutorConversationStore(admin);
  const owned = await store.getOwned(input.studentId, input.conversationId);
  if (!owned) return null;
  const listed = await store.listTurns(input.studentId, input.conversationId, {
    limit: input.limit ?? TUTOR_WORKSPACE_PAGE_TURNS,
    beforeSeq: input.beforeSeq ?? null,
  });
  const turns = listed.turns;
  const runStore = studentStore(input.studentId, {
    ...input.scope,
    subjectId: input.subjects[0]?.id ?? "",
    question: "",
  });
  const includeSynthetic = input.mode === "allowlist";
  const entries: StudentTutorConversationEntry[] = [];
  for (let index = 0; index < turns.length; index += 1) {
    const turn = turns[index]!;
    if (turn.role !== "assistant" || !turn.answerText) continue;
    const priorUser = [...turns.slice(0, index)].reverse().find((row) => row.role === "user");
    const question = priorUser?.questionText || turn.questionText;
    const subject =
      (turn.subjectId && input.subjects.find((item) => item.id === turn.subjectId)) ||
      (priorUser?.subjectId && input.subjects.find((item) => item.id === priorUser.subjectId)) ||
      null;

    let result: TutorAnswerResult | null = null;
    if (turn.runId) {
      const run = await runStore.read(input.studentId, turn.runId);
      if (run?.status === "succeeded" && run.answerStatus) {
        const sectionIds = turn.citationIds.length > 0 ? turn.citationIds : run.citationIds;
        const { data, error } = await admin.rpc("student_tutor_read_citations", {
          p_student_id: input.studentId,
          p_country_code: input.scope.countryCode,
          p_curriculum_code: input.scope.curriculumCode,
          p_subject_id: subject?.id ?? turn.subjectId ?? input.subjects[0]?.id ?? "",
          p_level_code: input.scope.levelCode,
          p_language_code: input.scope.languageCode,
          p_include_synthetic: includeSynthetic,
          p_section_ids: sectionIds,
        });
        if (error) throw searchError(error);
        const row = asRecord(data);
        const documents =
          row && Array.isArray(row.sections)
            ? row.sections.map(documentFromCitation).filter((item): item is TutorKnowledgeDocument => item != null)
            : [];
        result = studentResultFromRun(documents, run);
      }
    }
    if (!result) {
      // Prefer turn-stored answer + citations (active version) when the run row is unavailable.
      let citations: TutorAnswerResult["citations"] = [];
      if (turn.citationIds.length > 0) {
        const { data, error } = await admin.rpc("student_tutor_read_citations", {
          p_student_id: input.studentId,
          p_country_code: input.scope.countryCode,
          p_curriculum_code: input.scope.curriculumCode,
          p_subject_id: subject?.id ?? turn.subjectId ?? input.subjects[0]?.id ?? "",
          p_level_code: input.scope.levelCode,
          p_language_code: input.scope.languageCode,
          p_include_synthetic: includeSynthetic,
          p_section_ids: turn.citationIds,
        });
        if (!error) {
          const row = asRecord(data);
          const documents =
            row && Array.isArray(row.sections)
              ? row.sections.map(documentFromCitation).filter((item): item is TutorKnowledgeDocument => item != null)
              : [];
          citations = documents.map((document) => ({
            versionId: document.versionId,
            sectionId: document.sectionId,
            documentTitle: document.documentTitle,
            provenanceLabel: document.provenanceLabel,
            resourceKind: document.resourceKind,
            sectionLabel: document.sectionLabel,
            pageStart: document.pageStart,
            pageEnd: document.pageEnd,
            countryCode: document.countryCode,
            curriculumCode: document.curriculumCode,
            subjectId: document.subjectId,
            levelCode: document.levelCode,
            languageCode: document.languageCode,
            versionNumber: document.versionNumber,
            excerpt: document.bodyText.slice(0, 700),
          }));
        }
      }
      result = {
        status: "answered",
        answerMode: citations.length > 0 ? "source_supported" : "supplementary_explanation",
        answer: turn.answerText,
        answerVerified: false,
        citations,
        externalCitations: [],
        syllabusContext: [],
        supplementaryAnswer: null,
        insufficientReason: null,
        contentConflictSuspected: false,
        providerCalled: Boolean(turn.runId),
        limitations: TUTOR_RETRIEVAL_LIMITATIONS,
      };
    }
    let versionCount: number | null = turn.activeVersion != null ? turn.activeVersion : 1;
    if (store.listAnswerVersions) {
      try {
        const versions = await store.listAnswerVersions(input.studentId, turn.id);
        versionCount = versions.versions.length;
      } catch {
        // Keep a conservative count from activeVersion when listing fails.
      }
    }
    result = {
      ...result,
      // Prefer turn-stored answer text / citations when they differ from the run snapshot
      // (active regenerated version).
      answer: turn.answerText ?? result.answer,
      citations:
        turn.citationIds.length > 0 && result.citations.length > 0
          ? result.citations.filter((citation) => turn.citationIds.includes(citation.sectionId))
          : result.citations,
      resolvedSubject: subject,
      subjectSelection: subject ? "manual" : "auto",
      subjectCandidates: [],
      conversationId: input.conversationId,
      turnId: turn.id,
      parentTurnId: turn.parentTurnId,
      activeVersion: turn.activeVersion ?? 1,
      versionCount,
    };
    entries.push({
      question,
      result,
      userTurnId: priorUser?.id ?? null,
      seq: turn.seq ?? null,
    });
  }
  return {
    conversationId: input.conversationId,
    title: owned.title,
    entries,
    hasMore: listed.hasMore,
    oldestSeq: turns[0]?.seq ?? null,
  };
}

/** Recent chats for the workspace sidebar/drawer. Ownership enforced by the RPC. */
export async function listStudentTutorConversations(input: {
  studentId: string;
  limit?: number;
}): Promise<TutorConversationSummary[]> {
  if (process.env.STUDENT_TUTOR_CONVERSATIONS !== "on") return [];
  const admin = createSupabaseAdminClient();
  const store = createSupabaseTutorConversationStore(admin);
  if (!store.listConversations) return [];
  return store.listConversations(input.studentId, input.limit ?? 30);
}

/** Honest allowance from plan.ai_daily_limit + today's usage. Null fields mean unavailable. */
export async function loadStudentTutorAllowanceStatus(studentId: string): Promise<TutorAllowanceStatus | null> {
  if (process.env.STUDENT_TUTOR_CONVERSATIONS !== "on") return null;
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc("student_tutor_allowance_status", {
    p_student_id: studentId,
  });
  if (error || !data || typeof data !== "object") return null;
  const row = data as Record<string, unknown>;
  return {
    available: row.available === true,
    reason: row.reason === "not_entitled" || row.reason === "limit" ? row.reason : null,
    limit: typeof row.limit === "number" ? row.limit : null,
    used: typeof row.used === "number" ? row.used : null,
    remaining: typeof row.remaining === "number" ? row.remaining : null,
    resetsAt: typeof row.resetsAt === "string" ? row.resetsAt : null,
  };
}

/** Edit question: copy earlier turns into a new conversation; original stays intact. */
export async function branchStudentTutorConversation(input: {
  studentId: string;
  sourceConversationId: string;
  beforeUserTurnId: string;
  newConversationId: string;
}): Promise<{ conversationId: string; title: string | null; tipTurnId: string | null } | null> {
  if (process.env.STUDENT_TUTOR_CONVERSATIONS !== "on") return null;
  const admin = createSupabaseAdminClient();
  const store = createSupabaseTutorConversationStore(admin);
  if (!store.branchConversation) return null;
  const branched = await store.branchConversation(
    input.studentId,
    input.sourceConversationId,
    input.beforeUserTurnId,
    input.newConversationId,
  );
  const listed = await store.listTurns(input.studentId, branched.id, { limit: 1 });
  const tipTurnId = listed.turns.at(-1)?.id ?? null;
  return { conversationId: branched.id, title: branched.title, tipTurnId };
}

/** Switch the active regenerated answer version (no allowance charge). */
export async function setStudentTutorActiveAnswerVersion(input: {
  studentId: string;
  conversationId: string;
  assistantTurnId: string;
  versionNumber: number;
  mode: "allowlist" | "on";
  scope: Pick<TutorAnswerRequest, "countryCode" | "curriculumCode" | "levelCode" | "languageCode">;
  subjects: readonly TutorRoutableSubject[];
}): Promise<StudentTutorConversationEntry | null> {
  if (process.env.STUDENT_TUTOR_CONVERSATIONS !== "on") return null;
  const admin = createSupabaseAdminClient();
  const store = createSupabaseTutorConversationStore(admin);
  if (!store.setActiveAnswerVersion || !store.listAnswerVersions) return null;
  await store.setActiveAnswerVersion(input.studentId, input.assistantTurnId, input.versionNumber);
  const loaded = await loadStudentTutorConversation({
    studentId: input.studentId,
    conversationId: input.conversationId,
    mode: input.mode,
    scope: input.scope,
    subjects: input.subjects,
    limit: 40,
  });
  if (!loaded) return null;
  return loaded.entries.find((entry) => entry.result.turnId === input.assistantTurnId) ?? null;
}
