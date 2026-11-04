/**
 * In-memory stand-in for the student tutor reservation functions.
 * Unit tests use this. The isolated database script uses migration 067.
 */

import type { ExpansionCompletion, ExpansionDispatch, ExpansionStage } from "../answer/expansion-flow.ts";
import type { TutorCompletion } from "../answer/orchestrate.ts";

import type { StudentRunView, StudentTutorStore } from "./ask.ts";

type Run = StudentRunView & {
  studentId: string;
  questionHash: string;
  scopeKey: string;
  provider: string;
  model: string;
  outcomeHash: string | null;
  createdAt: number;
};

type Stage = {
  status: ExpansionStage["status"];
  phrases: string[];
  errorCode: string | null;
  latencyMs: number | null;
  outcomeHash: string | null;
  usageLogged: boolean;
};

export type StudentTutorUsage = { stage: "expansion" | "answer"; status: string; errorCode: string | null };

export class MemoryStudentTutorStore implements StudentTutorStore {
  readonly runs: Run[] = [];
  readonly stages = new Map<string, { expansion?: Stage; answer?: Stage }>();
  /** Stage audit. These rows do not each consume an allowance unit. */
  readonly usage: StudentTutorUsage[] = [];
  /** One entry per reserved operation. This is the allowance unit. */
  readonly allowance: string[] = [];
  otherFeatureUnits = 0;
  completeFailures = 0;
  expansionCompleteFailures = 0;
  private readonly dailyLimit: number;

  constructor(dailyLimit: number) {
    this.dailyLimit = dailyLimit;
  }

  async read(studentId: string, operationId: string): Promise<StudentRunView | null> {
    const run = this.runs.find((item) => item.runId === operationId);
    if (!run) return null;
    if (run.studentId !== studentId) throw new Error("TUTOR_FORBIDDEN");
    return { ...run, resumed: true };
  }

  async begin(input: Parameters<StudentTutorStore["begin"]>[0]): Promise<StudentRunView> {
    const scopeKey = [input.countryCode, input.curriculumCode, input.subjectId, input.levelCode, input.languageCode].join("|");
    const byId = this.runs.find((run) => run.runId === input.operationId);
    if (byId) {
      if (byId.studentId !== input.studentId) throw new Error("TUTOR_FORBIDDEN");
      if (byId.questionHash !== input.questionHash || byId.scopeKey !== scopeKey) throw new Error("TUTOR_AI_CONFLICT");
      return { ...byId, resumed: true };
    }
    const open = this.runs.find(
      (run) =>
        run.studentId === input.studentId &&
        run.questionHash === input.questionHash &&
        run.scopeKey === scopeKey &&
        (run.status === "reserved" || run.status === "dispatched" || run.status === "unknown" || run.status === "succeeded"),
    );
    if (open) return { ...open, resumed: true };
    const used = this.allowance.filter((studentId) => studentId === input.studentId).length + this.otherFeatureUnits;
    if (used >= this.dailyLimit) {
      throw new Error("TUTOR_AI_LIMIT");
    }
    const created: Run = {
      runId: input.operationId,
      studentId: input.studentId,
      status: "reserved",
      resumed: false,
      answerStatus: null,
      answerText: null,
      citationIds: [],
      externalCitations: [],
      insufficientReason: null,
      errorCode: null,
      providerCalled: false,
      questionHash: input.questionHash,
      scopeKey,
      provider: input.provider,
      model: input.model,
      outcomeHash: null,
      createdAt: Date.now(),
    };
    this.runs.push(created);
    this.allowance.push(input.studentId);
    return created;
  }

  async markDispatched(runId: string) {
    const run = this.runs.find((item) => item.runId === runId);
    if (!run || run.status !== "reserved") return false;
    run.status = "dispatched";
    return true;
  }

  async complete(runId: string, completion: TutorCompletion) {
    if (this.completeFailures > 0) {
      this.completeFailures -= 1;
      throw new Error("TUTOR_COMPLETE_UNAVAILABLE");
    }
    const run = this.must(runId);
    if (run.status === "succeeded" || run.status === "failed") {
      if (run.outcomeHash === completion.outcomeHash) return { idempotent: true };
      throw new Error("TUTOR_AI_CONFLICT");
    }
    if (run.status === "unknown") {
      if (run.outcomeHash === completion.outcomeHash) return { idempotent: true };
      throw new Error("TUTOR_AI_CONFLICT");
    }
    run.status = completion.status;
    run.answerStatus = completion.answerStatus;
    run.answerText = completion.answerText;
    run.citationIds = completion.citationIds;
    run.externalCitations = completion.externalCitations;
    run.insufficientReason = completion.insufficientReason;
    run.errorCode = completion.errorCode;
    run.providerCalled = completion.providerCalled;
    run.outcomeHash = completion.outcomeHash;
    if (completion.providerCalled) this.usage.push({ stage: "answer", status: completion.status, errorCode: completion.errorCode });
    return { idempotent: false };
  }

  async readExpansion(runId: string): Promise<ExpansionStage> {
    this.must(runId);
    const stage = this.stages.get(runId)?.expansion;
    if (!stage || stage.status === "absent") return { status: "absent", phrases: [], errorCode: null, latencyMs: null };
    return { status: stage.status, phrases: stage.phrases, errorCode: stage.errorCode, latencyMs: stage.latencyMs };
  }

  async markExpansionDispatched(runId: string): Promise<ExpansionDispatch> {
    const run = this.must(runId);
    if (run.status !== "reserved") throw new Error("TUTOR_FORBIDDEN");
    const existing = this.stages.get(runId)?.expansion;
    if (existing) return { acquired: false, status: existing.status, phrases: existing.phrases };
    const stage: Stage = { status: "dispatched", phrases: [], errorCode: null, latencyMs: null, outcomeHash: null, usageLogged: false };
    const bucket = this.stages.get(runId) ?? {};
    bucket.expansion = stage;
    this.stages.set(runId, bucket);
    return { acquired: true, status: "dispatched", phrases: [] };
  }

  async completeExpansion(runId: string, completion: ExpansionCompletion) {
    if (this.expansionCompleteFailures > 0) {
      this.expansionCompleteFailures -= 1;
      throw new Error("TUTOR_COMPLETE_UNAVAILABLE");
    }
    this.must(runId);
    const stage = this.stages.get(runId)?.expansion;
    if (!stage || stage.status !== "dispatched") {
      if (stage?.outcomeHash === completion.outcomeHash) return;
      throw new Error("TUTOR_AI_CONFLICT");
    }
    stage.status = completion.status;
    stage.phrases = completion.phrases;
    stage.errorCode = completion.errorCode;
    stage.latencyMs = completion.latencyMs;
    stage.outcomeHash = completion.outcomeHash;
    if (!stage.usageLogged) {
      stage.usageLogged = true;
      this.usage.push({ stage: "expansion", status: completion.status, errorCode: completion.errorCode });
    }
  }

  private must(runId: string) {
    const run = this.runs.find((item) => item.runId === runId);
    if (!run) throw new Error("TUTOR_FORBIDDEN");
    return run;
  }
}
