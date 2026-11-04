import "server-only";

import { createHash, randomUUID } from "node:crypto";

import { createDeepSeekProvider } from "@/lib/ai/theory-assessment/providers/deepseek";
import type { TheoryAssessmentProvider } from "@/lib/ai/theory-assessment/types";
import { parseApprovedTutorSections } from "@/lib/tutor/knowledge/desk-parse";
import { TUTOR_RETRIEVAL_LIMITATIONS } from "@/lib/tutor/knowledge/limits";
import { retrieveTutorAnswerEvidence, toCitation } from "@/lib/tutor/knowledge/retrieve";
import type { TutorKnowledgeDocument, TutorPassage } from "@/lib/tutor/knowledge/types";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { estimateTutorCostUsd, parseTutorAiConfig, type TutorAiConfig } from "./config";
import { tutorExpansionDecision } from "./expansion";
import {
  expansionParentAction,
  resolveTutorExpansion,
  type ExpansionCompletion,
  type ExpansionDispatch,
  type ExpansionParentAction,
  type ExpansionStage,
} from "./expansion-flow";
import { retrievalRequestFor, type TutorExpansionEvidence } from "./expansion";
import { answerFromDocuments, type TutorAnswerPipelineOutcome } from "./pipeline";
import {
  completionFromOutcome,
  dispatchTutorAnswer,
  isTutorConflict,
  persistTutorAnswerCompletion,
  type TutorAnswerRunStore,
  type TutorCompletion,
  type TutorRunSnapshot,
} from "./orchestrate";
import { createTutorFakeProvider } from "./providers/fake";
import { parseTutorAnswerRequest } from "./request";
import type { TutorAnswerCitation, TutorAnswerErrorCode, TutorAnswerRequest, TutorAnswerResult } from "./types";

type EnabledConfig = Extract<TutorAiConfig, { enabled: true }>;

const KNOWN_ERRORS = new Set<TutorAnswerErrorCode>([
  "forbidden",
  "not_configured",
  "invalid_scope",
  "empty_question",
  "question_too_long",
  "insufficient_evidence",
  "in_progress",
  "unknown_outcome",
  "busy",
  "conflict",
  "limit",
  "timeout",
  "rate_limited",
  "insufficient_balance",
  "authentication",
  "unavailable",
  "invalid_output",
  "provider_error",
]);

let cached: TutorAiConfig | undefined;
let reported = false;

export function getTutorAiConfig(): TutorAiConfig {
  cached ??= parseTutorAiConfig(process.env);
  if (!cached.enabled && cached.reason === "invalid" && !reported) {
    reported = true;
    console.error(`[tutor-ai] disabled: ${cached.problems.join("; ")}`);
  }
  return cached;
}

export function getTutorAiSettings() {
  const config = getTutorAiConfig();
  return { enabled: config.enabled, runLimit: config.enabled ? config.runLimit : 20 };
}

function providerFor(config: EnabledConfig): TheoryAssessmentProvider {
  if (config.provider === "deepseek") {
    return createDeepSeekProvider({ apiKey: config.apiKey, model: config.model, baseUrl: config.baseUrl });
  }
  return createTutorFakeProvider(config.fakeOutcome, config.model);
}

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function mapBeginError(message: string | null | undefined): TutorAnswerErrorCode {
  const value = message ?? "";
  if (value.includes("TUTOR_FORBIDDEN")) return "forbidden";
  if (value.includes("TUTOR_BUSY")) return "busy";
  if (value.includes("TUTOR_AI_CONFLICT")) return "conflict";
  if (value.includes("TUTOR_AI_LIMIT")) return "limit";
  if (value.includes("TUTOR_INVALID")) return "invalid_scope";
  return "unavailable";
}

function knownError(code: string | null): TutorAnswerErrorCode {
  if (code && KNOWN_ERRORS.has(code as TutorAnswerErrorCode)) return code as TutorAnswerErrorCode;
  return "provider_error";
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function asStringArray(value: unknown) {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : [];
}

function snapshotFrom(value: unknown): TutorRunSnapshot | null {
  const row = asRecord(value);
  const runId = row?.runId;
  const status = row?.status;
  if (typeof runId !== "string") return null;
  if (status !== "reserved" && status !== "dispatched" && status !== "succeeded" && status !== "failed" && status !== "unknown") {
    return null;
  }
  const answerStatus = row?.answerStatus;
  return {
    runId,
    status,
    resumed: row?.resumed === true,
    answerStatus: answerStatus === "answered" || answerStatus === "insufficient_evidence" ? answerStatus : null,
    answerText: typeof row?.answerText === "string" ? row.answerText : null,
    citationIds: asStringArray(row?.citationIds),
    externalCitations: [],
    insufficientReason: typeof row?.insufficientReason === "string" ? row.insufficientReason : null,
    errorCode: typeof row?.errorCode === "string" ? row.errorCode : null,
    providerDetail: typeof row?.providerDetail === "string" ? row.providerDetail : null,
    providerCalled: row?.providerCalled === true,
  };
}

function createRunStore(
  user: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  admin: ReturnType<typeof createSupabaseAdminClient>,
  request: TutorAnswerRequest,
  questionHash: string,
  inputHash: string,
  config: EnabledConfig,
): TutorAnswerRunStore {
  return {
    async reserve(input) {
      const { data, error } = await user.rpc("admin_begin_tutor_ai_answer", {
        p_country_code: request.countryCode,
        p_curriculum_code: request.curriculumCode,
        p_subject_id: request.subjectId,
        p_level_code: request.levelCode,
        p_language_code: request.languageCode,
        p_question_hash: questionHash,
        p_input_hash: inputHash,
        p_provider: config.provider,
        p_model: config.model,
        p_operation_id: input.operationId,
      });
      if (error) throw new Error(error.message);
      const snapshot = snapshotFrom(data);
      if (!snapshot || snapshot.runId.length === 0) throw new Error("TUTOR_AI_INVALID_RESULT");
      if (input.questionHash !== questionHash) throw new Error("TUTOR_AI_CONFLICT");
      return snapshot;
    },
    async markDispatched(runId) {
      const { data, error } = await admin.rpc("tutor_ai_mark_dispatched", { p_run_id: runId });
      if (error) throw new Error(error.message);
      const row = asRecord(data);
      return row?.acquired === true;
    },
    async complete(runId, completion) {
      const { data, error } = await admin.rpc("tutor_ai_complete_answer_run", {
        p_run_id: runId,
        p_outcome: completion,
      });
      if (error) throw new Error(error.message);
      return { idempotent: asRecord(data)?.idempotent === true };
    },
  };
}

async function loadApprovedDocuments(request: TutorAnswerRequest): Promise<TutorKnowledgeDocument[] | null> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_list_approved_tutor_sections", {
    p_country_code: request.countryCode,
    p_curriculum_code: request.curriculumCode,
    p_subject_id: request.subjectId,
    p_level_code: request.levelCode,
    p_language_code: request.languageCode,
  });
  if (error) {
    console.error("[tutor-ai] list approved", error.code, error.message);
    return null;
  }
  const parsed = parseApprovedTutorSections(data);
  return parsed?.documents ?? null;
}

export type AskTutorResult =
  | { ok: true; result: TutorAnswerResult; operationId: string | null }
  | { ok: false; error: TutorAnswerErrorCode; operationId: string | null };

function citationFrom(passage: TutorPassage): TutorAnswerCitation {
  return { ...toCitation(passage), excerpt: passage.text };
}

function passageFrom(document: TutorKnowledgeDocument): TutorPassage {
  return {
    role: "reference",
    untrusted: true,
    versionId: document.versionId,
    sectionId: document.sectionId,
    sourceId: document.sourceId,
    documentTitle: document.documentTitle,
    resourceKind: document.resourceKind,
    sectionLabel: document.sectionLabel,
    sectionOrder: document.sectionOrder,
    pageStart: document.pageStart,
    pageEnd: document.pageEnd,
    countryCode: document.countryCode,
    curriculumCode: document.curriculumCode,
    subjectId: document.subjectId,
    levelCode: document.levelCode,
    languageCode: document.languageCode,
    versionNumber: document.versionNumber,
    provenanceLabel: document.provenanceLabel,
    overlap: 0,
    text: document.bodyText.slice(0, 700),
    truncated: document.bodyText.length > 700,
  };
}

function resultFromSnapshot(documents: readonly TutorKnowledgeDocument[], snapshot: TutorRunSnapshot): TutorAnswerResult | null {
  if (snapshot.answerStatus == null) return null;
  const wanted = new Set(snapshot.citationIds);
  const citations = documents.flatMap((document) => {
    if (!wanted.has(document.sectionId) || document.resourceKind !== "teaching_explanation") return [];
    return [citationFrom(passageFrom(document))];
  });
  if (snapshot.answerStatus === "insufficient_evidence") {
    return {
      status: "insufficient_evidence",
      answerMode: "insufficient_evidence",
      answer: null,
      answerVerified: false,
      citations: [],
      externalCitations: [],
      syllabusContext: [],
      supplementaryAnswer: null,
      insufficientReason: snapshot.insufficientReason,
      contentConflictSuspected: false,
      providerCalled: snapshot.providerCalled,
      limitations: TUTOR_RETRIEVAL_LIMITATIONS,
    };
  }
  if (!snapshot.answerText) return null;
  if (citations.length === 0) return null;
  return {
    status: "answered",
    answerMode: "source_supported",
    answer: snapshot.answerText,
    answerVerified: false,
    citations,
    externalCitations: [],
    syllabusContext: [],
    supplementaryAnswer: null,
    insufficientReason: null,
    contentConflictSuspected: false,
    providerCalled: snapshot.providerCalled,
    limitations: TUTOR_RETRIEVAL_LIMITATIONS,
  };
}

function present(outcome: TutorAnswerPipelineOutcome, operationId: string): AskTutorResult {
  if (outcome.status === "failed") return { ok: false, error: outcome.errorCode, operationId };
  return { ok: true, result: outcome.result, operationId };
}

function expansionStageFrom(value: unknown): ExpansionStage {
  const row = asRecord(value);
  const status = row?.status;
  if (status !== "dispatched" && status !== "succeeded" && status !== "failed" && status !== "unknown") {
    return { status: "absent", phrases: [], errorCode: null, latencyMs: null };
  }
  return {
    status,
    phrases: asStringArray(row?.phrases),
    errorCode: typeof row?.errorCode === "string" ? row.errorCode : null,
    latencyMs: typeof row?.latencyMs === "number" ? row.latencyMs : null,
  };
}

function expansionDispatchFrom(value: unknown): ExpansionDispatch {
  const stage = expansionStageFrom(value);
  return { acquired: asRecord(value)?.acquired === true, status: stage.status, phrases: stage.phrases };
}

async function closeReservedRun(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  runId: string,
  completion: TutorCompletion,
) {
  const { data, error } = await admin.rpc("tutor_ai_complete_reserved_run", {
    p_run_id: runId,
    p_outcome: completion,
  });
  if (error) throw new Error(error.message);
  return { idempotent: asRecord(data)?.idempotent === true };
}

function parentCompletion(config: EnabledConfig, outcome: TutorAnswerPipelineOutcome) {
  return completionFromOutcome(outcome, {
    provider: config.provider,
    model: config.model,
    estimatedCostUsd: null,
  });
}

async function finishDispatched(
  config: EnabledConfig,
  documents: readonly TutorKnowledgeDocument[],
  request: TutorAnswerRequest,
  store: TutorAnswerRunStore,
  operationId: string,
  questionHash: string,
  prepared?: TutorExpansionEvidence | null,
): Promise<AskTutorResult> {
  const provider = providerFor(config);
  let executed;
  try {
    executed = await dispatchTutorAnswer({
      operationId,
      questionHash,
      store,
      meta: (outcome) => ({
        provider: config.provider,
        model: config.model,
        estimatedCostUsd: estimateTutorCostUsd(config.pricing, outcome.usage),
      }),
      callProvider: () =>
        answerFromDocuments(
          documents,
          request,
          provider,
          { timeoutMs: config.timeoutMs, maxOutputTokens: config.maxOutputTokens },
          null,
          prepared,
        ),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const mapped = mapBeginError(message);
    if (mapped === "unavailable") console.error("[tutor-ai] reserve", message);
    return { ok: false, error: mapped, operationId };
  }

  if (executed.kind === "blocked") return { ok: false, error: executed.error, operationId: executed.runId };
  if (executed.kind === "resumed") {
    if (executed.snapshot.status === "unknown") return { ok: false, error: "unknown_outcome", operationId: executed.snapshot.runId };
    if (executed.snapshot.status === "failed") {
      return { ok: false, error: knownError(executed.snapshot.errorCode), operationId: executed.snapshot.runId };
    }
    const rebuilt = resultFromSnapshot(documents, executed.snapshot);
    if (!rebuilt) return { ok: false, error: "unavailable", operationId: executed.snapshot.runId };
    return { ok: true, result: rebuilt, operationId: executed.snapshot.runId };
  }

  if (executed.kind === "needs_completion") {
    try {
      await persistTutorAnswerCompletion(store, executed.runId, executed.completion);
    } catch (error) {
      if (isTutorConflict(error)) return { ok: false, error: "conflict", operationId: executed.runId };
      console.error("[tutor-ai] complete retry", executed.runId, error instanceof Error ? error.message : "error");
      return { ok: false, error: "unavailable", operationId: executed.runId };
    }
  } else if (executed.outcome.status === "failed") {
    console.error(
      `[tutor-ai] run ${executed.runId} ${config.provider}/${config.model} ${executed.outcome.certainty}: ${executed.outcome.errorCode} ${executed.outcome.detail ?? ""}`.trim(),
    );
  }

  return present(executed.outcome, executed.runId);
}

/**
 * Admin-only tutor answer. Requires content.edit. Query expansion stays off unless
 * TUTOR_QUERY_EXPANSION=on. Embeddings are not loaded. A dispatched or unknown
 * operation is not sent again. Students use the separate student tutor pilot and cannot call this function.
 */
export async function askTutorAnswer(input: unknown): Promise<AskTutorResult> {
  const config = getTutorAiConfig();
  if (!config.enabled) return { ok: false, error: "not_configured", operationId: null };

  const parsed = parseTutorAnswerRequest(input);
  if (!parsed.ok) return { ok: false, error: parsed.code, operationId: null };

  const documents = await loadApprovedDocuments(parsed.value);
  if (!documents) return { ok: false, error: "unavailable", operationId: parsed.value.operationId ?? null };

  const operationId = parsed.value.operationId ?? randomUUID();
  const questionHash = sha256(parsed.value.question.toLocaleLowerCase("en"));
  const inputHash = sha256(JSON.stringify({ ...parsed.value, operationId, documentCount: documents.length }));
  const retrievalRequest = retrievalRequestFor(parsed.value);
  // OpenAI and local embeddings stay off. Their modules are not loaded on this path.
  const evidence = retrieveTutorAnswerEvidence(documents, retrievalRequest, null);
  const provider = providerFor(config);
  const options = { timeoutMs: config.timeoutMs, maxOutputTokens: config.maxOutputTokens };
  const decision = tutorExpansionDecision(config.queryExpansion, documents, retrievalRequest, evidence);

  if (decision !== "expand") {
    if (evidence.teaching.length === 0) {
      console.info(`[tutor-ai] expansion ${decision}`);
      const skipped = await answerFromDocuments(documents, parsed.value, provider, options, null);
      if (skipped.providerCalled) return { ok: false, error: "unavailable", operationId: null };
      if (skipped.status === "failed") return { ok: false, error: skipped.errorCode, operationId: null };
      return { ok: true, result: skipped.result, operationId: null };
    }
    const user = await createSupabaseServerClient();
    const admin = createSupabaseAdminClient();
    const { error: limitError } = await admin.rpc("tutor_ai_set_run_limit", { p_run_limit: config.runLimit });
    if (limitError) {
      console.error("[tutor-ai] set limit", limitError.code, limitError.message);
      return { ok: false, error: mapBeginError(limitError.message), operationId };
    }
    const store = createRunStore(user, admin, parsed.value, questionHash, inputHash, config);
    return finishDispatched(config, documents, parsed.value, store, operationId, questionHash, null);
  }

  const user = await createSupabaseServerClient();
  const admin = createSupabaseAdminClient();
  const { error: limitError } = await admin.rpc("tutor_ai_set_run_limit", { p_run_limit: config.runLimit });
  if (limitError) {
    console.error("[tutor-ai] set limit", limitError.code, limitError.message);
    return { ok: false, error: mapBeginError(limitError.message), operationId };
  }
  const store = createRunStore(user, admin, parsed.value, questionHash, inputHash, config);
  let snapshot;
  try {
    snapshot = await store.reserve({ operationId, questionHash });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const mapped = mapBeginError(message);
    if (mapped === "unavailable") console.error("[tutor-ai] reserve", message);
    return { ok: false, error: mapped, operationId };
  }
  if (snapshot.status === "succeeded") {
    const rebuilt = resultFromSnapshot(documents, snapshot);
    if (!rebuilt) return { ok: false, error: "unavailable", operationId: snapshot.runId };
    return { ok: true, result: rebuilt, operationId: snapshot.runId };
  }
  if (snapshot.status === "failed") return { ok: false, error: knownError(snapshot.errorCode), operationId: snapshot.runId };
  if (snapshot.status === "unknown" || snapshot.status === "dispatched") {
    return { ok: false, error: "unknown_outcome", operationId: snapshot.runId };
  }

  const resolved = await resolveTutorExpansion({
    documents,
    request: parsed.value,
    providerName: config.provider,
    model: config.model,
    timeoutMs: config.timeoutMs,
    provider,
    estimateCost: (usage) => estimateTutorCostUsd(config.pricing, usage),
    readStage: async () => {
      const { data, error } = await admin.rpc("tutor_ai_read_expansion", { p_run_id: snapshot.runId });
      if (error) throw new Error(error.message);
      return expansionStageFrom(data);
    },
    markDispatched: async () => {
      const { data, error } = await admin.rpc("tutor_ai_mark_expansion_dispatched", { p_run_id: snapshot.runId });
      if (error) throw new Error(error.message);
      return expansionDispatchFrom(data);
    },
    completeStage: async (completion: ExpansionCompletion) => {
      const { error } = await admin.rpc("tutor_ai_complete_expansion", {
        p_run_id: snapshot.runId,
        p_outcome: completion,
      });
      if (error) throw new Error(error.message);
    },
  });

  if (resolved.kind === "not_sent") {
    const mapped = mapBeginError(resolved.message);
    if (mapped === "busy" || mapped === "conflict" || mapped === "invalid_scope") {
      return { ok: false, error: mapped, operationId: snapshot.runId };
    }
    try {
      await store.markDispatched(snapshot.runId);
      await store.complete(
        snapshot.runId,
        parentCompletion(config, {
          status: "failed",
          providerCalled: false,
          errorCode: "unavailable",
          certainty: "confirmed",
          usage: null,
          latencyMs: null,
          teachingIds: [],
          syllabusIds: [],
        }),
      );
    } catch (error) {
      console.error("[tutor-ai] expansion setup", error instanceof Error ? error.message : "error");
    }
    return { ok: false, error: "unavailable", operationId: snapshot.runId };
  }
  if (resolved.kind === "conflict") return { ok: false, error: "conflict", operationId: snapshot.runId };
  if (resolved.kind === "persist_failed" || resolved.kind === "blocked") {
    return { ok: false, error: resolved.kind === "blocked" && resolved.status === "dispatched" ? "in_progress" : "unknown_outcome", operationId: snapshot.runId };
  }
  if (resolved.kind === "unknown" || resolved.kind === "failed") {
    const outcome: TutorAnswerPipelineOutcome =
      resolved.kind === "unknown"
        ? {
            status: "failed",
            providerCalled: false,
            errorCode: resolved.errorCode,
            certainty: "unknown",
            usage: null,
            latencyMs: resolved.latencyMs,
            detail: resolved.errorCode,
            teachingIds: [],
            syllabusIds: [],
          }
        : {
            status: "failed",
            providerCalled: false,
            errorCode: resolved.errorCode,
            certainty: "confirmed",
            usage: null,
            latencyMs: resolved.latencyMs,
            teachingIds: [],
            syllabusIds: [],
          };
    try {
      await closeReservedRun(admin, snapshot.runId, parentCompletion(config, outcome));
    } catch (error) {
      if (isTutorConflict(error)) return { ok: false, error: "conflict", operationId: snapshot.runId };
      console.error("[tutor-ai] expansion close", error instanceof Error ? error.message : "error");
      return { ok: false, error: "unknown_outcome", operationId: snapshot.runId };
    }
    return { ok: false, error: resolved.kind === "unknown" ? "unknown_outcome" : resolved.errorCode, operationId: snapshot.runId };
  }

  if (resolved.evidence.teaching.length === 0) {
    const missed = await answerFromDocuments(documents, parsed.value, provider, options, null, resolved.evidence);
    if (missed.providerCalled || missed.status === "failed") {
      return { ok: false, error: "unavailable", operationId: snapshot.runId };
    }
    try {
      await closeReservedRun(admin, snapshot.runId, parentCompletion(config, missed));
    } catch (error) {
      if (isTutorConflict(error)) return { ok: false, error: "conflict", operationId: snapshot.runId };
      console.error("[tutor-ai] expansion miss", error instanceof Error ? error.message : "error");
      return { ok: false, error: "unknown_outcome", operationId: snapshot.runId };
    }
    return { ok: true, result: missed.result, operationId: snapshot.runId };
  }

  return finishDispatched(config, documents, parsed.value, store, operationId, questionHash, resolved.evidence);
}

/** In-process path for the local smoke script. Does not write usage rows or require a migration. */
export async function askTutorAnswerFromDocuments(
  documents: readonly TutorKnowledgeDocument[],
  input: unknown,
): Promise<AskTutorResult> {
  const config = getTutorAiConfig();
  if (!config.enabled) return { ok: false, error: "not_configured", operationId: null };
  const parsed = parseTutorAnswerRequest(input);
  if (!parsed.ok) return { ok: false, error: parsed.code, operationId: null };
  const outcome = await answerFromDocuments(documents, parsed.value, providerFor(config), {
    timeoutMs: config.timeoutMs,
    maxOutputTokens: config.maxOutputTokens,
  });
  if (outcome.status === "failed") return { ok: false, error: outcome.errorCode, operationId: null };
  return { ok: true, result: outcome.result, operationId: null };
}

/**
 * Records a confirmed result the server already holds for an unknown run.
 * Service role only. Does not call the provider. A timeout does not prove that
 * DeepSeek avoided a charge, and Ask tutor does not send the operation again.
 */
/**
 * Records a confirmed expansion result the server already holds.
 * Does not call DeepSeek. A reserved parent stays reserved when phrases are confirmed,
 * so the next Ask for that operation reuses them and does not expand again.
 * A confirmed failure closes a reserved parent. An unknown parent stays closed.
 * A parent that is already dispatched is not dispatched again.
 */
export async function reconcileUnknownTutorExpansionRun(runId: string, completion: ExpansionCompletion) {
  if (completion.status === "unknown") return { ok: false as const, error: "conflict" as const };
  const { data, error } = await createSupabaseAdminClient().rpc("tutor_ai_reconcile_unknown_expansion", {
    p_run_id: runId,
    p_outcome: completion,
  });
  if (error) {
    if (error.message.includes("TUTOR_AI_CONFLICT")) return { ok: false as const, error: "conflict" as const };
    console.error("[tutor-ai] reconcile expansion", error.code, error.message);
    return { ok: false as const, error: "unavailable" as const };
  }
  const row = asRecord(data);
  const parentStatus = typeof row?.parentStatus === "string" ? row.parentStatus : "";
  const stageStatus = typeof row?.status === "string" ? row.status : "";
  const parentAction = row?.parentAction;
  if (parentAction !== "resume" && parentAction !== "closed" && parentAction !== "unchanged") {
    return { ok: false as const, error: "unavailable" as const };
  }
  const expected = expansionParentAction(parentStatus, stageStatus);
  if (parentAction !== expected) return { ok: false as const, error: "unavailable" as const };
  return {
    ok: true as const,
    idempotent: row?.idempotent === true,
    parentAction: parentAction as ExpansionParentAction,
  };
}

export async function reconcileUnknownTutorAnswerRun(runId: string, completion: TutorCompletion) {
  if (completion.status === "unknown") return { ok: false as const, error: "conflict" as const };
  const { data, error } = await createSupabaseAdminClient().rpc("tutor_ai_reconcile_unknown_run", {
    p_run_id: runId,
    p_outcome: completion,
  });
  if (error) {
    if (error.message.includes("TUTOR_AI_CONFLICT")) return { ok: false as const, error: "conflict" as const };
    console.error("[tutor-ai] reconcile", error.code, error.message);
    return { ok: false as const, error: "unavailable" as const };
  }
  return { ok: true as const, idempotent: asRecord(data)?.idempotent === true };
}
