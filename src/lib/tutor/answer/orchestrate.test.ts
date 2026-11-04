import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  completionFromOutcome,
  dispatchTutorAnswer,
  persistTutorAnswerCompletion,
  reconcileUnknownTutorAnswer,
  type TutorAnswerRunStore,
  type TutorCompletion,
  type TutorRunSnapshot,
  type TutorRunStatus,
} from "./orchestrate.ts";
import { providerFailureCertainty, type TutorAnswerPipelineOutcome } from "./pipeline.ts";

const migrationsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../supabase/migrations");

type Row = {
  id: string;
  questionHash: string;
  status: TutorRunStatus;
  outcomeHash: string | null;
  answerStatus: TutorRunSnapshot["answerStatus"];
  answerText: string | null;
  citationIds: string[];
  externalCitations: TutorRunSnapshot["externalCitations"];
  insufficientReason: string | null;
  errorCode: string | null;
  providerDetail: string | null;
  uncertaintyDetail: string | null;
  providerCalled: boolean;
};

function snapshot(row: Row, resumed: boolean): TutorRunSnapshot {
  return {
    runId: row.id,
    status: row.status,
    resumed,
    answerStatus: row.answerStatus,
    answerText: row.answerText,
    citationIds: row.citationIds,
    externalCitations: row.externalCitations,
    insufficientReason: row.insufficientReason,
    errorCode: row.errorCode,
    providerDetail: row.providerDetail,
    providerCalled: row.providerCalled,
  };
}

function createMemoryStore(limit: number) {
  const rows: Row[] = [];
  let chain = Promise.resolve();
  let open = 0;
  function locked<T>(fn: () => T | Promise<T>): Promise<T> {
    const run = chain.then(async () => {
      open += 1;
      try {
        return await fn();
      } finally {
        open -= 1;
      }
    });
    chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
  const store: TutorAnswerRunStore & { open: () => number; rows: Row[] } = {
    open: () => open,
    rows,
    reserve(input) {
      return locked(() => {
        const byId = rows.find((row) => row.id === input.operationId);
        if (byId) {
          if (byId.questionHash !== input.questionHash) throw new Error("TUTOR_AI_CONFLICT");
          return snapshot(byId, true);
        }
        const blocking = rows.find(
          (row) =>
            row.questionHash === input.questionHash &&
            (row.status === "reserved" || row.status === "dispatched" || row.status === "unknown"),
        );
        if (blocking) return snapshot(blocking, true);
        if (rows.length >= limit) throw new Error("TUTOR_AI_LIMIT");
        const row: Row = {
          id: input.operationId,
          questionHash: input.questionHash,
          status: "reserved",
          outcomeHash: null,
          answerStatus: null,
          answerText: null,
          citationIds: [],
          externalCitations: [],
          insufficientReason: null,
          errorCode: null,
          providerDetail: null,
          uncertaintyDetail: null,
          providerCalled: false,
        };
        rows.push(row);
        return snapshot(row, false);
      });
    },
    markDispatched(runId) {
      return locked(() => {
        const row = rows.find((item) => item.id === runId);
        if (!row) throw new Error("TUTOR_AI_NOT_FOUND");
        if (row.status === "dispatched") return false;
        if (row.status !== "reserved") throw new Error("TUTOR_AI_NOT_PENDING");
        row.status = "dispatched";
        return true;
      });
    },
    complete(runId, completion) {
      return locked(() => {
        const row = rows.find((item) => item.id === runId);
        if (!row) throw new Error("TUTOR_AI_NOT_FOUND");
        if (row.status === "succeeded" || row.status === "failed") {
          if (row.outcomeHash === completion.outcomeHash) return { idempotent: true };
          throw new Error("TUTOR_AI_CONFLICT");
        }
        if (row.status === "unknown") {
          if (completion.status === "unknown") {
            if (row.outcomeHash === completion.outcomeHash) return { idempotent: true };
            throw new Error("TUTOR_AI_CONFLICT");
          }
          row.status = completion.status;
          row.outcomeHash = completion.outcomeHash;
          row.answerStatus = completion.answerStatus;
          row.answerText = completion.answerText;
          row.citationIds = completion.citationIds;
          row.externalCitations = completion.externalCitations;
          row.insufficientReason = completion.insufficientReason;
          row.errorCode = completion.status === "succeeded" ? null : completion.errorCode;
          return { idempotent: false };
        }
        if (completion.reconcile || row.status !== "dispatched") throw new Error("TUTOR_AI_NOT_PENDING");
        row.status = completion.status;
        row.outcomeHash = completion.outcomeHash;
        row.answerStatus = completion.answerStatus;
        row.answerText = completion.answerText;
        row.citationIds = completion.citationIds;
        row.externalCitations = completion.externalCitations;
        row.insufficientReason = completion.insufficientReason;
        row.errorCode = completion.errorCode;
        row.providerDetail = completion.status === "unknown" ? (completion.providerDetail ?? completion.errorCode) : completion.providerDetail;
        row.uncertaintyDetail = completion.status === "unknown" ? row.providerDetail : null;
        row.providerCalled = completion.providerCalled;
        return { idempotent: false };
      });
    },
  };
  return store;
}

function answered(text = "Plants make food using light."): TutorAnswerPipelineOutcome {
  return {
    status: "succeeded",
    providerCalled: true,
    usage: { inputTokens: 12, outputTokens: 20, cachedInputTokens: 0 },
    latencyMs: 8,
    teachingIds: ["fixture-teach-1"],
    syllabusIds: [],
    result: {
      status: "answered",
      answerMode: "source_supported",
      answer: text,
      answerVerified: false,
      citations: [],
      externalCitations: [],
      syllabusContext: [],
      supplementaryAnswer: null,
      insufficientReason: null,
      contentConflictSuspected: false,
      providerCalled: true,
      limitations: [],
    },
  };
}

const meta = (outcome: TutorAnswerPipelineOutcome) => ({
  provider: "fake",
  model: "fake-tutor-v1",
  estimatedCostUsd: outcome.usage ? 0.000001 : null,
});

test("a timeout is unknown and a finished HTTP error is confirmed", () => {
  assert.equal(providerFailureCertainty("timeout", "fake timeout"), "unknown");
  assert.equal(providerFailureCertainty("unavailable", "network error"), "unknown");
  assert.equal(providerFailureCertainty("provider_error", "AbortError"), "unknown");
  assert.equal(providerFailureCertainty("unavailable", "HTTP 500 upstream"), "confirmed");
  assert.equal(providerFailureCertainty("authentication", "HTTP 401 sk-secret"), "confirmed");
  assert.equal(providerFailureCertainty("rate_limited", "fake rate_limited"), "confirmed");
  assert.equal(providerFailureCertainty("invalid_output", "model output failed validation"), "confirmed");
});

test("migration 064 keeps the cap in trusted settings and does not abandon a run", () => {
  const sql = fs.readFileSync(path.join(migrationsDir, "20261023120000_064_tutor_answer_pilot.sql"), "utf8");
  assert.doesNotMatch(sql, /abandoned/);
  assert.doesNotMatch(sql, /3 minutes/);
  const begin = sql.slice(sql.indexOf("function public.admin_begin_tutor_ai_answer"), sql.indexOf("$fn$", sql.indexOf("function public.admin_begin_tutor_ai_answer")));
  assert.doesNotMatch(begin, /p_run_limit/);
  assert.match(begin, /p_operation_id uuid/);
  assert.match(sql, /pg_advisory_xact_lock/);
  assert.match(sql, /tutor_ai_set_run_limit/);
  assert.match(sql, /TUTOR_BUSY/);
  assert.match(sql, /TUTOR_AI_CONFLICT/);
  const applied = fs
    .readdirSync(migrationsDir)
    .filter((name) => name >= "20261021120000_053" && name < "20261023120000_064" && name.endsWith(".sql"));
  assert.ok(applied.length >= 11);
});

test("concurrent different questions stop at the last allowance and do not call the provider twice", async () => {
  const store = createMemoryStore(1);
  let calls = 0;
  const run = (operationId: string, questionHash: string) =>
    dispatchTutorAnswer({
      operationId,
      questionHash,
      store,
      meta,
      callProvider: async () => {
        assert.equal(store.open(), 0);
        calls += 1;
        return answered();
      },
    });
  const results = await Promise.allSettled([
    run("64000000-0000-4000-8000-000000000001", "a".repeat(64)),
    run("64000000-0000-4000-8000-000000000002", "b".repeat(64)),
  ]);
  const fulfilled = results.filter((result) => result.status === "fulfilled");
  const rejected = results.filter((result) => result.status === "rejected");
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(calls, 1);
  assert.match(String(rejected[0]?.status === "rejected" ? rejected[0].reason : ""), /TUTOR_AI_LIMIT/);
  assert.equal(store.rows.length, 1);
});

test("a duplicate operation and a delayed provider call do not start a second provider call", async () => {
  const store = createMemoryStore(5);
  let calls = 0;
  let release: (outcome: TutorAnswerPipelineOutcome) => void = () => undefined;
  const gate = new Promise<TutorAnswerPipelineOutcome>((resolve) => {
    release = resolve;
  });
  let markStarted: () => void = () => undefined;
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  const input = {
    operationId: "64000000-0000-4000-8000-000000000010",
    questionHash: "c".repeat(64),
    store,
    meta,
    callProvider: async () => {
      assert.equal(store.open(), 0);
      calls += 1;
      markStarted();
      return gate;
    },
  };
  const first = dispatchTutorAnswer(input);
  await started;
  const duplicate = await dispatchTutorAnswer(input);
  assert.equal(duplicate.kind, "blocked");
  assert.equal(duplicate.kind === "blocked" ? duplicate.error : "", "unknown_outcome");
  assert.equal(calls, 1);
  assert.equal(store.rows[0]?.status, "dispatched");
  release(answered());
  const done = await first;
  assert.equal(done.kind, "done");
  assert.equal(calls, 1);
  const after = await dispatchTutorAnswer(input);
  assert.equal(after.kind, "resumed");
  assert.equal(after.kind === "resumed" ? after.snapshot.status : "", "succeeded");
  assert.equal(calls, 1);
});

test("an unknown timeout blocks another provider call for the same question", async () => {
  const store = createMemoryStore(5);
  let calls = 0;
  const questionHash = "d".repeat(64);
  const first = await dispatchTutorAnswer({
    operationId: "64000000-0000-4000-8000-000000000020",
    questionHash,
    store,
    meta,
    callProvider: async () => {
      assert.equal(store.open(), 0);
      calls += 1;
      const failed: TutorAnswerPipelineOutcome = {
        status: "failed",
        providerCalled: true,
        errorCode: "timeout",
        certainty: "unknown",
        detail: "request aborted",
        usage: null,
        latencyMs: 30,
        teachingIds: ["fixture-teach-1"],
        syllabusIds: [],
      };
      return failed;
    },
  });
  assert.equal(first.kind, "done");
  assert.equal(store.rows[0]?.status, "unknown");
  assert.equal(store.rows[0]?.providerDetail, "request aborted");
  assert.equal(store.rows[0]?.errorCode, "timeout");
  const second = await dispatchTutorAnswer({
    operationId: "64000000-0000-4000-8000-000000000021",
    questionHash,
    store,
    meta,
    callProvider: async () => {
      calls += 1;
      return answered();
    },
  });
  assert.equal(second.kind, "resumed");
  assert.equal(second.kind === "resumed" ? second.snapshot.status : "", "unknown");
  assert.equal(calls, 1);
});

test("a successful generation can retry completion without a second provider call", async () => {
  const store = createMemoryStore(5);
  let fail = true;
  const original = store.complete.bind(store);
  store.complete = async (runId, completion) => {
    if (fail) {
      fail = false;
      throw new Error("connection reset");
    }
    return original(runId, completion);
  };
  let calls = 0;
  const first = await dispatchTutorAnswer({
    operationId: "64000000-0000-4000-8000-000000000030",
    questionHash: "e".repeat(64),
    store,
    meta,
    callProvider: async () => {
      assert.equal(store.open(), 0);
      calls += 1;
      return answered("From the approved note.");
    },
  });
  assert.equal(first.kind, "needs_completion");
  assert.equal(calls, 1);
  if (first.kind !== "needs_completion") return;
  const saved = await persistTutorAnswerCompletion(store, first.runId, first.completion);
  assert.equal(saved.idempotent, false);
  assert.equal(calls, 1);
  assert.equal(store.rows[0]?.status, "succeeded");
  assert.equal(store.rows[0]?.answerText, "From the approved note.");
  const again = await persistTutorAnswerCompletion(store, first.runId, first.completion);
  assert.equal(again.idempotent, true);
  assert.equal(calls, 1);
  const conflict: TutorCompletion = { ...first.completion, answerText: "A different answer.", outcomeHash: "ab".repeat(32) };
  await assert.rejects(() => persistTutorAnswerCompletion(store, first.runId, conflict), /TUTOR_AI_CONFLICT/);
  assert.equal(store.rows[0]?.answerText, "From the approved note.");
  assert.equal(calls, 1);
  const repeat = completionFromOutcome(answered("From the approved note."), meta(answered("From the approved note.")));
  assert.equal(repeat.outcomeHash, first.completion.outcomeHash);
});

test("an unknown timeout can be reconciled later without a second provider call", async () => {
  const store = createMemoryStore(5);
  let calls = 0;
  const operationId = "64000000-0000-4000-8000-000000000040";
  const first = await dispatchTutorAnswer({
    operationId,
    questionHash: "f".repeat(64),
    store,
    meta,
    callProvider: async () => {
      assert.equal(store.open(), 0);
      calls += 1;
      const timedOut: TutorAnswerPipelineOutcome = {
        status: "failed",
        providerCalled: true,
        errorCode: "timeout",
        certainty: "unknown",
        detail: "request aborted",
        usage: null,
        latencyMs: 30,
        teachingIds: ["fixture-teach-1"],
        syllabusIds: [],
      };
      return timedOut;
    },
  });
  assert.equal(first.kind, "done");
  assert.equal(calls, 1);
  assert.equal(store.rows[0]?.status, "unknown");
  const confirmed = completionFromOutcome(answered("From the approved note."), meta(answered("From the approved note.")));
  const saved = await reconcileUnknownTutorAnswer(store, operationId, confirmed);
  assert.equal(saved.idempotent, false);
  assert.equal(calls, 1);
  assert.equal(store.rows[0]?.status, "succeeded");
  assert.equal(store.rows[0]?.answerText, "From the approved note.");
  assert.equal(store.rows[0]?.providerDetail, "request aborted");
  assert.equal(store.rows[0]?.uncertaintyDetail, "request aborted");
  const again = await reconcileUnknownTutorAnswer(store, operationId, confirmed);
  assert.equal(again.idempotent, true);
  assert.equal(calls, 1);
  const conflict: TutorCompletion = { ...confirmed, answerText: "A different answer.", outcomeHash: "ab".repeat(32) };
  await assert.rejects(() => reconcileUnknownTutorAnswer(store, operationId, conflict), /TUTOR_AI_CONFLICT/);
  assert.equal(store.rows[0]?.answerText, "From the approved note.");
  assert.equal(store.rows[0]?.providerDetail, "request aborted");
  assert.equal(calls, 1);
});
