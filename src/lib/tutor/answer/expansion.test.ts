import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import type { TheoryAssessmentProvider } from "../../ai/theory-assessment/types.ts";
import type { TutorKnowledgeDocument } from "../knowledge/types.ts";

import { parseTutorAiConfig } from "./config.ts";
import { evaluateTutorExpansion, observeTutorExpansionQualityPaid } from "./expansion-eval.ts";
import {
  expansionParentAction,
  reconcileUnknownTutorExpansion,
  resolveTutorExpansion,
  type ExpansionCompletion,
  type ExpansionStage,
} from "./expansion-flow.ts";
import {
  buildTutorExpansionUserPrompt,
  parseTutorExpansionOutput,
  retrievalRequestFor,
  searchTutorWithAids,
  tutorExpansionDecision,
} from "./expansion.ts";
import { retrieveTutorAnswerEvidence, tutorHasApprovedTeaching } from "../knowledge/retrieve.ts";
import { dispatchTutorAnswer, type TutorAnswerRunStore, type TutorRunSnapshot } from "./orchestrate.ts";
import { TUTOR_ANSWER_FIXTURE_SUBJECT } from "./fixtures.ts";
import type { TutorAnswerRequest } from "./types.ts";

const migrationsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../supabase/migrations");

const request: TutorAnswerRequest = {
  countryCode: "GH",
  curriculumCode: "wassce",
  subjectId: TUTOR_ANSWER_FIXTURE_SUBJECT,
  levelCode: "shs",
  languageCode: "en",
  question: "How do green organisms generate nutrients from sunshine?",
};

function teaching(sectionId: string, bodyText: string, extras: Partial<TutorKnowledgeDocument> = {}): TutorKnowledgeDocument {
  return {
    versionId: sectionId,
    sectionId,
    sourceId: sectionId,
    documentTitle: "Synthetic teaching note",
    resourceKind: "teaching_explanation",
    sectionLabel: "Section",
    sectionOrder: 0,
    pageStart: 2,
    pageEnd: 3,
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: TUTOR_ANSWER_FIXTURE_SUBJECT,
    levelCode: "shs",
    languageCode: "en",
    versionNumber: 1,
    provenanceLabel: "Synthetic fixture",
    status: "approved",
    bodyText,
    ...extras,
  };
}

function stageStore() {
  let stage: ExpansionStage & { hash: string | null } = {
    status: "absent",
    phrases: [],
    errorCode: null,
    latencyMs: null,
    hash: null,
  };
  let open = 0;
  const events: string[] = [];
  return {
    events,
    open: () => open,
    async read() {
      open += 1;
      events.push("read");
      open -= 1;
      return stage;
    },
    async mark() {
      open += 1;
      events.push("mark");
      try {
        if (stage.status !== "absent") return { acquired: false, status: stage.status, phrases: stage.phrases };
        stage = { ...stage, status: "dispatched" };
        return { acquired: true, status: "dispatched" as const, phrases: [] };
      } finally {
        open -= 1;
      }
    },
    async complete(completion: ExpansionCompletion) {
      open += 1;
      events.push("complete");
      try {
        if (stage.hash && stage.hash !== completion.outcomeHash) throw new Error("TUTOR_AI_CONFLICT");
        stage = {
          status: completion.status,
          phrases: completion.phrases,
          errorCode: completion.errorCode,
          latencyMs: completion.latencyMs,
          hash: completion.outcomeHash,
        };
      } finally {
        open -= 1;
      }
    },
  };
}

function provider(content: string, calls: { n: number }, open: () => number): TheoryAssessmentProvider {
  return {
    id: "fake",
    model: "deterministic-expansion",
    async assess(input) {
      assert.equal(open(), 0);
      assert.equal(JSON.parse(input.user).question, request.question);
      assert.deepEqual(Object.keys(JSON.parse(input.user)).sort(), ["instruction", "language", "question"]);
      calls.n += 1;
      return { ok: true, content, usage: { inputTokens: 11, outputTokens: 7, cachedInputTokens: 0 } };
    },
  };
}

test("a lexical miss still sees approved teaching and does not call the provider while expansion is off", async () => {
  const plant = teaching(
    "plant",
    "Plants make food using light in their leaves.",
    {
      documentTitle: "Synthetic plant teaching note",
      sectionLabel: "Leaves",
      subjectId: "33333333-3333-4333-8333-333333333333",
    },
  );
  const asked: TutorAnswerRequest = {
    ...request,
    subjectId: plant.subjectId,
    question: "How do green organisms manufacture nourishment from sunshine?",
  };
  const scope = retrievalRequestFor(asked);
  const evidence = retrieveTutorAnswerEvidence([plant], scope, null);
  assert.equal(evidence.teaching.length, 0);
  assert.equal(tutorHasApprovedTeaching([plant], scope), true);
  assert.equal(tutorExpansionDecision(false, [plant], scope, evidence), "disabled");
  assert.equal(tutorExpansionDecision(true, [plant], scope, evidence), "expand");
  assert.equal(tutorExpansionDecision(true, [], scope, evidence), "missing_content");

  const calls = { n: 0 };
  const store = stageStore();
  const resolved = await resolveTutorExpansion({
    documents: [plant],
    request: asked,
    providerName: "fake",
    model: "deterministic-expansion",
    timeoutMs: 5_000,
    provider: {
      id: "fake",
      model: "deterministic-expansion",
      async assess(input) {
        calls.n += 1;
        assert.equal(JSON.parse(input.user).question, asked.question);
        assert.equal(JSON.parse(input.user).language, "en");
        return {
          ok: true,
          content: JSON.stringify({ phrases: ["plants light leaves"] }),
          usage: { inputTokens: 4, outputTokens: 3, cachedInputTokens: 0 },
        };
      },
    },
    readStage: store.read,
    markDispatched: store.mark,
    completeStage: store.complete,
  });
  assert.equal(calls.n, 1);
  assert.deepEqual(store.events.slice(0, 2), ["read", "mark"]);
  assert.equal(resolved.kind, "ready");
  if (resolved.kind === "ready") assert.equal(resolved.evidence.teaching[0]?.sectionId, "plant");

  const reused = await resolveTutorExpansion({
    documents: [plant],
    request: asked,
    providerName: "fake",
    model: "deterministic-expansion",
    timeoutMs: 5_000,
    provider: {
      id: "fake",
      model: "deterministic-expansion",
      async assess() {
        calls.n += 1;
        return { ok: true, content: "{}", usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 } };
      },
    },
    readStage: store.read,
    markDispatched: store.mark,
    completeStage: store.complete,
  });
  assert.equal(calls.n, 1);
  assert.equal(reused.kind, "ready");

  const failedStore = stageStore();
  const failed = await resolveTutorExpansion({
    documents: [plant],
    request: asked,
    providerName: "fake",
    model: "deterministic-expansion",
    timeoutMs: 5_000,
    provider: {
      id: "fake",
      model: "deterministic-expansion",
      async assess() {
        calls.n += 1;
        return { ok: false, error: "provider_error", detail: "stub", usage: null };
      },
    },
    readStage: failedStore.read,
    markDispatched: failedStore.mark,
    completeStage: failedStore.complete,
  });
  assert.equal(failed.kind, "failed");

  const missStore = stageStore();
  const searched = await resolveTutorExpansion({
    documents: [plant],
    request: asked,
    providerName: "fake",
    model: "deterministic-expansion",
    timeoutMs: 5_000,
    provider: {
      id: "fake",
      model: "deterministic-expansion",
      async assess() {
        calls.n += 1;
        return {
          ok: true,
          content: JSON.stringify({ phrases: ["photosynthesis chlorophyll"] }),
          usage: { inputTokens: 4, outputTokens: 3, cachedInputTokens: 0 },
        };
      },
    },
    readStage: missStore.read,
    markDispatched: missStore.mark,
    completeStage: missStore.complete,
  });
  assert.equal(searched.kind, "ready");
  if (searched.kind === "ready") assert.equal(searched.evidence.teaching.length, 0);
  assert.equal(calls.n, 3);
});

test("query expansion stays off unless TUTOR_QUERY_EXPANSION is on", () => {
  const deepseek = parseTutorAiConfig({ TUTOR_AI_PROVIDER: "deepseek", DEEPSEEK_API_KEY: "sk-test-key-not-real-0001" });
  assert.equal(deepseek.enabled && deepseek.queryExpansion, false);
  const on = parseTutorAiConfig({ TUTOR_AI_PROVIDER: "fake", NODE_ENV: "test", TUTOR_QUERY_EXPANSION: "on" });
  assert.equal(on.enabled && on.queryExpansion, true);
  const bad = parseTutorAiConfig({ TUTOR_AI_PROVIDER: "fake", NODE_ENV: "test", TUTOR_QUERY_EXPANSION: "deepseek" });
  assert.equal(bad.enabled, false);
});

test("expansion output keeps at most three short phrases and cannot change scope", () => {
  const parsed = parseTutorExpansionOutput(
    JSON.stringify({
      phrases: ["leaves sunlight", "x".repeat(90), "leaves sunlight", request.question, "glucose leaves", "roots minerals"],
      countryCode: "NG",
      answer: "SECRET_ANSWER_KEY",
    }),
    request.question,
  );
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.deepEqual(parsed.phrases, ["leaves sunlight", "glucose leaves", "roots minerals"]);
  assert.equal(parseTutorExpansionOutput("not json", request.question).ok, false);
});

test("search keeps the original question, the requested scope, and approved teaching only", () => {
  const documents = [
    teaching("light", "Leaves use sunlight to produce glucose."),
    teaching("draft", "Leaves use sunlight to produce glucose.", { status: "draft" }),
    teaching("gone", "Leaves use sunlight to produce glucose.", { status: "withdrawn" }),
    teaching("nigeria", "Leaves use sunlight to produce glucose.", { countryCode: "NG" }),
    teaching("syllabus", "Learners should describe photosynthesis.", { resourceKind: "syllabus_objective" }),
  ];
  const scope = retrievalRequestFor(request);
  const missed = searchTutorWithAids(documents, scope, []);
  assert.equal(missed.teaching.length, 0);
  const found = searchTutorWithAids(documents, scope, ["leaves sunlight glucose", "country NG"]);
  assert.deepEqual(found.teaching.map((passage) => passage.sectionId), ["light"]);
  assert.equal(found.teaching[0]?.countryCode, "GH");
  assert.equal(found.teaching[0]?.text.includes("SECRET"), false);
  const direct = searchTutorWithAids(documents, { ...scope, query: "How do leaves use sunlight?" }, ["nigeria sunlight"]);
  assert.deepEqual(direct.teaching.map((passage) => passage.sectionId), ["light"]);
});

test("one expansion is dispatched before the call, then reused, and an uncertain call is not repeated", async () => {
  const documents = [teaching("light", "Leaves use sunlight to produce glucose.")];
  const store = stageStore();
  const calls = { n: 0 };
  const first = await resolveTutorExpansion({
    documents,
    request,
    providerName: "fake",
    model: "deterministic-expansion",
    timeoutMs: 5_000,
    provider: provider(JSON.stringify({ phrases: ["leaves sunlight glucose"] }), calls, store.open),
    readStage: store.read,
    markDispatched: store.mark,
    completeStage: store.complete,
  });
  assert.equal(first.kind, "ready");
  if (first.kind !== "ready") return;
  assert.equal(first.providerCalled, true);
  assert.deepEqual(first.evidence.teaching.map((passage) => passage.sectionId), ["light"]);
  assert.deepEqual(store.events, ["read", "mark", "complete"]);
  assert.equal(calls.n, 1);
  assert.equal(buildTutorExpansionUserPrompt(request.question, "en").includes("produce glucose"), false);

  const second = await resolveTutorExpansion({
    documents,
    request,
    providerName: "fake",
    model: "deterministic-expansion",
    timeoutMs: 5_000,
    provider: provider("{}", calls, store.open),
    readStage: store.read,
    markDispatched: store.mark,
    completeStage: store.complete,
  });
  assert.equal(second.kind, "ready");
  assert.equal(calls.n, 1);

  const uncertain = stageStore();
  const timedOut: TheoryAssessmentProvider = {
    id: "fake",
    model: "deterministic-expansion",
    async assess() {
      calls.n += 1;
      return { ok: false, error: "timeout", usage: null, detail: "timeout" };
    },
  };
  const failed = await resolveTutorExpansion({
    documents,
    request,
    providerName: "fake",
    model: "deterministic-expansion",
    timeoutMs: 5_000,
    provider: timedOut,
    readStage: uncertain.read,
    markDispatched: uncertain.mark,
    completeStage: uncertain.complete,
  });
  assert.equal(failed.kind, "unknown");
  const again = await resolveTutorExpansion({
    documents,
    request,
    providerName: "fake",
    model: "deterministic-expansion",
    timeoutMs: 5_000,
    provider: timedOut,
    readStage: uncertain.read,
    markDispatched: uncertain.mark,
    completeStage: uncertain.complete,
  });
  assert.equal(again.kind, "unknown");
  assert.equal(calls.n, 2);
});

test("deterministic expansion report separates gains, false matches and refusals", async () => {
  const report = await evaluateTutorExpansion();
  const row = (id: string) => report.rows.find((item) => item.id === id);
  assert.deepEqual(report.retrievalGains.sort(), ["embedded_expansion", "mathematics", "paraphrase"]);
  assert.deepEqual(report.falseMatches, ["misleading"]);
  assert.deepEqual(report.expectedRefusals.sort(), ["syllabus_only", "unsupported", "wrong_scope"]);
  assert.equal(row("direct")?.expansionCalls, 0);
  assert.equal(row("direct")?.answerCalls, 1);
  assert.equal(row("misleading")?.expansionCalls, 0);
  assert.deepEqual(row("misleading")?.teachingIds, ["roots"]);
  assert.deepEqual(row("paraphrase")?.teachingIds, ["light"]);
  assert.equal(row("unsupported")?.expansionCalls, 1);
  assert.equal(row("unsupported")?.answerCalls, 0);
  assert.deepEqual(row("embedded_expansion")?.teachingIds, ["light-gh"]);
  assert.deepEqual(row("conflict")?.teachingIds, ["light-food", "soil-food"]);
  assert.equal(row("conflict")?.expansionCalls, 0);
  assert.equal(row("conflict")?.answerCalls, 1);
  for (const item of report.rows) {
    assert.equal(item.expansionCalls <= 1 && item.answerCalls <= 1, true);
    assert.equal(item.answerVerified === null || item.answerVerified === false, true);
    assert.equal(item.expansionSawPassage, false);
    assert.equal(item.answerContainsSecret, false);
    assert.equal(item.deepseekQuality, false);
    assert.equal(item.tokensMeasured, false);
    if (item.expansionPromptKeys.length > 0) {
      assert.deepEqual(item.expansionPromptKeys, ["instruction", "language", "question"]);
    }
  }
  assert.equal(report.replacesEmbeddings, false);
  assert.equal(report.deepseekLatencyMeasured, false);
  await assert.rejects(() =>
    observeTutorExpansionQualityPaid(
      { id: "fake", model: "x", assess: async () => ({ ok: true, content: "{}", usage: { inputTokens: null, outputTokens: null, cachedInputTokens: null } }) },
      undefined,
      1,
    ),
  );
});

test("the paid expansion cap counts expansion and answer calls and does not run without confirmation", async () => {
  let calls = 0;
  const provider: TheoryAssessmentProvider = {
    id: "fake",
    model: "deterministic-expansion",
    async assess() {
      calls += 1;
      return {
        ok: true,
        content: JSON.stringify({ phrases: ["leaves sunlight glucose"], status: "answered", answer: "checked", citationIds: ["light"] }),
        usage: { inputTokens: 3, outputTokens: 2, cachedInputTokens: 0 },
      };
    },
  };
  const observed = await observeTutorExpansionQualityPaid(provider, "confirm-spend", 1);
  assert.equal(observed.requests, 1);
  assert.equal(calls, 1);
  assert.equal(observed.tokensMeasured, true);
  assert.equal(observed.inputTokens, 3);
  assert.ok(observed.rows.some((row) => row.stopped));
});

test("one operation makes one expansion call and one answer call, and an identical retry does not write again", async () => {
  const documents = [teaching("light", "Leaves use sunlight to produce glucose.")];
  let expansionCalls = 0;
  let answerCalls = 0;
  let stage: ExpansionStage & { hash: string | null } = {
    status: "absent",
    phrases: [],
    errorCode: null,
    latencyMs: null,
    hash: null,
  };
  let chain = Promise.resolve();
  const locked = <T,>(fn: () => T): Promise<T> => {
    const run = chain.then(fn);
    chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
  const expansion: TheoryAssessmentProvider = {
    id: "fake",
    model: "deterministic-expansion",
    async assess() {
      expansionCalls += 1;
      return {
        ok: true,
        content: JSON.stringify({ phrases: ["leaves sunlight glucose"] }),
        usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0 },
      };
    },
  };
  const run = () =>
    resolveTutorExpansion({
      documents,
      request,
      providerName: "fake",
      model: "deterministic-expansion",
      timeoutMs: 5_000,
      provider: expansion,
      readStage: () => locked(() => stage),
      markDispatched: () =>
        locked(() => {
          if (stage.status !== "absent") return { acquired: false, status: stage.status, phrases: stage.phrases };
          stage = { ...stage, status: "dispatched" };
          return { acquired: true, status: "dispatched" as const, phrases: [] };
        }),
      completeStage: (completion) =>
        locked(() => {
          if (stage.hash && stage.hash !== completion.outcomeHash) throw new Error("TUTOR_AI_CONFLICT");
          if (stage.hash === completion.outcomeHash) return;
          stage = {
            status: completion.status,
            phrases: completion.phrases,
            errorCode: completion.errorCode,
            latencyMs: completion.latencyMs,
            hash: completion.outcomeHash,
          };
        }),
    });
  const [first, second] = await Promise.all([run(), run()]);
  assert.equal(expansionCalls, 1);
  assert.equal(first.kind === "ready" || second.kind === "ready", true);
  const savedHash = stage.hash;
  await run();
  assert.equal(expansionCalls, 1);
  assert.equal(stage.hash, savedHash);
  assert.equal(stage.phrases[0], "leaves sunlight glucose");

  const rows = new Map<string, { status: "reserved" | "dispatched" | "succeeded"; hash: string | null }>();
  const answerStore: TutorAnswerRunStore = {
    reserve(input) {
      return locked(() => {
        const row = rows.get(input.operationId) ?? { status: "reserved" as const, hash: null };
        rows.set(input.operationId, row);
        const snapshot: TutorRunSnapshot = {
          runId: input.operationId,
          status: row.status,
          resumed: row.status !== "reserved" || row.hash !== null,
          answerStatus: null,
          answerText: null,
          citationIds: [],
          externalCitations: [],
          insufficientReason: null,
          errorCode: null,
          providerDetail: null,
          providerCalled: false,
        };
        return snapshot;
      });
    },
    markDispatched(runId) {
      return locked(() => {
        const row = rows.get(runId);
        if (!row || row.status !== "reserved") return false;
        row.status = "dispatched";
        return true;
      });
    },
    complete(runId, completion) {
      return locked(() => {
        const row = rows.get(runId);
        if (!row) throw new Error("TUTOR_AI_NOT_FOUND");
        if (row.hash && row.hash !== completion.outcomeHash) throw new Error("TUTOR_AI_CONFLICT");
        if (row.hash === completion.outcomeHash) return { idempotent: true };
        row.status = completion.status === "unknown" ? "dispatched" : "succeeded";
        row.hash = completion.outcomeHash;
        return { idempotent: false };
      });
    },
  };
  const answer = () =>
    dispatchTutorAnswer({
      operationId: "answer-operation",
      questionHash: "a".repeat(64),
      store: answerStore,
      meta: () => ({ provider: "fake", model: "deterministic-expansion", estimatedCostUsd: null }),
      callProvider: async () => {
        answerCalls += 1;
        return {
          status: "succeeded",
          providerCalled: true,
          result: {
            status: "answered",
            answerMode: "source_supported",
            answer: "Leaves use sunlight.",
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
          usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0 },
          latencyMs: 5,
          teachingIds: ["light"],
          syllabusIds: [],
        };
      },
    });
  await Promise.all([answer(), answer()]);
  assert.equal(answerCalls, 1);

  let providerCalls = 0;
  const saved = await reconcileUnknownTutorExpansion({
    completion: {
      status: "succeeded",
      outcomeHash: "a".repeat(64),
      provider: "fake",
      model: "deterministic-expansion",
      phrases: ["leaves sunlight"],
      errorCode: null,
      providerDetail: null,
      inputTokens: null,
      outputTokens: null,
      cachedInputTokens: null,
      estimatedCostUsd: null,
      latencyMs: 4,
    },
    save: async () => {
      providerCalls += 0;
      return { idempotent: false, parentAction: expansionParentAction("reserved", "succeeded") };
    },
  });
  assert.equal(saved.parentAction, "resume");
  assert.equal(providerCalls, 0);
  assert.equal(expansionParentAction("unknown", "succeeded"), "closed");
  assert.equal(expansionParentAction("dispatched", "succeeded"), "unchanged");
  await assert.rejects(
    () =>
      reconcileUnknownTutorExpansion({
        completion: {
          status: "unknown",
          outcomeHash: "b".repeat(64),
          provider: "fake",
          model: "deterministic-expansion",
          phrases: [],
          errorCode: "timeout",
          providerDetail: "timeout",
          inputTokens: null,
          outputTokens: null,
          cachedInputTokens: null,
          estimatedCostUsd: null,
          latencyMs: 4,
        },
        save: async () => {
          throw new Error("save must not run");
        },
      }),
    /TUTOR_AI_INVALID_RESULT/,
  );
});

test("migration 066 tracks expansion separately and leaves 064 unchanged", () => {
  const current = fs.readFileSync(path.join(migrationsDir, "20261023120000_064_tutor_answer_pilot.sql"), "utf8");
  const next = fs.readFileSync(path.join(migrationsDir, "20261023160000_066_tutor_query_expansion.sql"), "utf8");
  assert.equal(current.includes("tutor_ai_run_stages"), false);
  assert.match(next, /tutor_ai_run_stages/);
  assert.match(next, /set lock_timeout = '3s'/);
  assert.match(next, /revoke all on function public\.tutor_ai_mark_expansion_dispatched\(uuid\) from public, anon, authenticated, service_role/);
  assert.match(next, /grant execute on function public\.tutor_ai_complete_expansion\(uuid, jsonb\) to service_role/);
  assert.match(next, /grant execute on function public\.tutor_ai_reconcile_unknown_expansion\(uuid, jsonb\) to service_role/);
  for (const name of [
    "tutor_ai_mark_expansion_dispatched",
    "tutor_ai_complete_expansion",
    "tutor_ai_complete_reserved_run",
    "tutor_ai_reconcile_unknown_expansion",
  ]) {
    const start = next.indexOf(`function public.${name}`);
    const body = next.slice(start, next.indexOf(`revoke all on function public.${name}`));
    assert.ok(body.includes("pg_advisory_xact_lock") && body.indexOf("pg_advisory_xact_lock") < body.indexOf("for update"), name);
  }
  assert.equal(next.includes("raise exception") && next.includes("errcode = '40"), false);
  const server = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "server.ts"), "utf8");
  assert.ok(server.indexOf("await store.reserve") < server.indexOf("await resolveTutorExpansion"));
  assert.match(server, /tutorExpansionDecision\(config\.queryExpansion, documents, retrievalRequest, evidence\)/);
  assert.equal(server.includes("createTutorEmbeddingProvider"), false);
});
