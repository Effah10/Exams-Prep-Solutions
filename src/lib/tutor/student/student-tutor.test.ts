/**
 * Fixture tests for the student tutor. They use the fake provider and an in-memory store.
 * Database behaviour is proved separately by scripts/local-067-student-tutor-verify/run.mjs.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { TUTOR_ANSWER_FIXTURE_SUBJECT, TUTOR_ANSWER_SMOKE_QUESTION, TUTOR_ANSWER_TEACHING_FIXTURES } from "../answer/fixtures.ts";
import type { TutorAiConfig } from "../answer/config.ts";
import { createTutorFakeProvider } from "../answer/providers/fake.ts";
import type { TheoryAssessmentProvider } from "../../ai/theory-assessment/types.ts";
import type { TutorAnswerRequest } from "../answer/types.ts";
import type { TutorKnowledgeDocument } from "../knowledge/types.ts";

import { TUTOR_EXTERNAL_DOMAIN_POLICY_VERSION } from "../external/policy.ts";
import type { TutorExternalRuntime } from "../external/runtime-types.ts";
import { createMemoryExternalBudgetStore, createMemoryExternalCacheStore, createMemoryProviderQuotaStore } from "../external/memory-store.ts";

import { decideStudentTutorAccess, documentsForStudentPilot, isSyntheticTutorFixture } from "./access.ts";
import {
  askStudentTutor,
  isObsoleteStageAPolicyReplay,
  searchFromDocuments,
  studentResultFromRun,
  TUTOR_EXAM_POLICY_QUESTION_HASH_PREFIX,
} from "./ask.ts";
import { MemoryStudentTutorStore } from "./memory-store.ts";

test("student tutor search never selects tutor_knowledge_sections over PostgREST", () => {
  const serverPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "server.ts");
  const source = fs.readFileSync(serverPath, "utf8");
  assert.equal(source.includes('from("tutor_knowledge_sections")'), false);
  assert.equal(source.includes("hydrateScopeSupportText"), false);
});

function enabledExternal(searchCalls: { n: number }): TutorExternalRuntime {
  return {
    config: {
      enabled: true,
      preferredProvider: "tavily",
      deepseekFallbackEnabled: false,
      tavilyApiKey: "test-tavily",
      deepseekApiKey: null,
      deepseekBaseUrl: "https://api.deepseek.com",
      maxResults: 3,
      timeoutMs: 8000,
      maxBytes: 250000,
      cacheTtlHours: 24,
      studentDayLimit: 5,
      appDayLimit: 25,
      monthLimit: 300,
      deepseekMonthlySpendCapUsd: 5,
      domainPolicyVersion: TUTOR_EXTERNAL_DOMAIN_POLICY_VERSION,
      allowPaidExtraction: false,
    },
    providers: {
      tavily: {
        id: "tavily",
        async search() {
          searchCalls.n += 1;
          return { ok: true, hits: [], provider: "tavily", latencyMs: 1 };
        },
      },
    },
    budget: createMemoryExternalBudgetStore({ studentDayLimit: 5, appDayLimit: 25, monthLimit: 300 }),
    cache: createMemoryExternalCacheStore(),
    quota: createMemoryProviderQuotaStore(),
  };
}

const STUDENT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222233";
const OPERATION = "33333333-3333-4333-8333-333333333333";

const readyEnv = {
  STUDENT_TUTOR_PILOT: "allowlist",
  STUDENT_TUTOR_ALLOWLIST: STUDENT,
  STUDENT_TUTOR_COUNTRY: "GH",
  STUDENT_TUTOR_CURRICULUM: "wassce",
  STUDENT_TUTOR_LEVEL: "shs",
  STUDENT_TUTOR_LANGUAGE: "en",
};

function config(queryExpansion = false): Extract<TutorAiConfig, { enabled: true }> {
  return {
    enabled: true,
    provider: "fake",
    fakeOutcome: "ok",
    model: "fake-tutor-v1",
    timeoutMs: 5000,
    maxOutputTokens: 400,
    pricing: null,
    runLimit: 20,
    queryExpansion,
  };
}

function request(question = TUTOR_ANSWER_SMOKE_QUESTION, operationId = OPERATION): TutorAnswerRequest {
  return {
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: TUTOR_ANSWER_FIXTURE_SUBJECT,
    levelCode: "shs",
    languageCode: "en",
    question,
    operationId,
  };
}

function counting(outcome: Parameters<typeof createTutorFakeProvider>[0] = "ok") {
  const inner = createTutorFakeProvider(outcome);
  let calls = 0;
  const provider: TheoryAssessmentProvider = {
    id: "fake",
    model: inner.model,
    async assess(input) {
      calls += 1;
      return inner.assess(input);
    },
  };
  return { provider, calls: () => calls };
}

function realNote(): TutorKnowledgeDocument {
  return {
    ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
    sectionId: "real-teach-1",
    documentTitle: "Plant nutrition teaching notes",
    provenanceLabel: "School teaching note",
    bodyText: "Plants make food using light in their leaves.",
  };
}

test("the pilot is off until the flag and scope are explicit", () => {
  const base = { studentId: STUDENT, isActive: true, entitled: true, countryCode: "GH" };
  const unset = decideStudentTutorAccess({ ...base, env: {} });
  assert.equal(unset.ok, false);
  if (!unset.ok) assert.equal(unset.reason, "pilot_off");
  const off = decideStudentTutorAccess({ ...base, env: { STUDENT_TUTOR_PILOT: "off" } });
  assert.equal(off.ok, false);
  if (!off.ok) assert.equal(off.reason, "pilot_off");
  const missingScope = decideStudentTutorAccess({
    ...base,
    env: { STUDENT_TUTOR_PILOT: "allowlist", STUDENT_TUTOR_ALLOWLIST: STUDENT },
  });
  assert.equal(missingScope.ok, false);
  if (!missingScope.ok) assert.equal(missingScope.reason, "scope_unconfigured");

  const otherCountry = decideStudentTutorAccess({ ...base, countryCode: "NG", env: readyEnv });
  assert.equal(otherCountry.ok, false);
  if (!otherCountry.ok) assert.equal(otherCountry.reason, "country_unavailable");

  const stranger = decideStudentTutorAccess({ ...base, studentId: OTHER, env: readyEnv });
  assert.equal(stranger.ok, false);
  if (!stranger.ok) assert.equal(stranger.reason, "not_included");

  const strangerUnpaid = decideStudentTutorAccess({ ...base, studentId: OTHER, entitled: false, env: readyEnv });
  assert.equal(strangerUnpaid.ok, false);
  if (!strangerUnpaid.ok) assert.equal(strangerUnpaid.reason, "not_included");

  const inactive = decideStudentTutorAccess({ ...base, isActive: false, env: readyEnv });
  assert.equal(inactive.ok, false);
  if (!inactive.ok) assert.equal(inactive.reason, "inactive");

  const unpaid = decideStudentTutorAccess({ ...base, entitled: false, env: readyEnv });
  assert.equal(unpaid.ok, false);
  if (!unpaid.ok) assert.equal(unpaid.reason, "not_entitled");

  const allowed = decideStudentTutorAccess({ ...base, env: readyEnv });
  assert.equal(allowed.ok, true);
  if (allowed.ok) assert.equal(allowed.scope.countryCode, "GH");
});

test("an eligible student receives one unverified answer with server citation metadata", async () => {
  const counted = counting("ok");
  const store = new MemoryStudentTutorStore(5);
  const asked = await askStudentTutor({
    studentId: STUDENT,
    mode: "allowlist",
    request: request(),
    documents: TUTOR_ANSWER_TEACHING_FIXTURES,
    config: config(),
    provider: counted.provider,
    store,
    operationId: OPERATION,
  });
  assert.equal(asked.ok, true);
  if (!asked.ok) return;
  assert.equal(asked.result.answerVerified, false);
  assert.equal(asked.result.citations[0]?.documentTitle, "Synthetic plant teaching note");
  assert.equal(asked.result.citations[0]?.pageStart, 2);
  assert.equal(asked.result.citations[0]?.pageEnd, 3);
  assert.equal(counted.calls(), 1);
  assert.equal(store.runs.length, 1);
  assert.equal(store.usage.filter((row) => row.stage === "answer").length, 1);
});

test("a repeated operation does not call the provider again", async () => {
  const counted = counting("ok");
  const store = new MemoryStudentTutorStore(5);
  const first = await askStudentTutor({
    studentId: STUDENT,
    mode: "allowlist",
    request: request(),
    documents: TUTOR_ANSWER_TEACHING_FIXTURES,
    config: config(),
    provider: counted.provider,
    store,
    operationId: OPERATION,
  });
  const second = await askStudentTutor({
    studentId: STUDENT,
    mode: "allowlist",
    request: request(),
    documents: TUTOR_ANSWER_TEACHING_FIXTURES,
    config: config(),
    provider: counted.provider,
    store,
    operationId: OPERATION,
  });
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(counted.calls(), 1);
  assert.equal(store.runs.length, 1);
  assert.equal(store.usage.length, 1);
});

test("another student cannot resume the operation", async () => {
  const counted = counting("ok");
  const store = new MemoryStudentTutorStore(5);
  await askStudentTutor({
    studentId: STUDENT,
    mode: "allowlist",
    request: request(),
    documents: TUTOR_ANSWER_TEACHING_FIXTURES,
    config: config(),
    provider: counted.provider,
    store,
    operationId: OPERATION,
  });
  const stolen = await askStudentTutor({
    studentId: OTHER,
    mode: "allowlist",
    request: request(),
    documents: TUTOR_ANSWER_TEACHING_FIXTURES,
    config: config(),
    provider: counted.provider,
    store,
    operationId: OPERATION,
  });
  assert.equal(stolen.ok, false);
  if (!stolen.ok) assert.equal(stolen.error, "forbidden");
  assert.equal(counted.calls(), 1);
});

test("a missing entitlement is rejected before a provider call", async () => {
  const counted = counting("ok");
  const store = new MemoryStudentTutorStore(5);
  store.begin = async () => {
    throw new Error("TUTOR_NOT_ENTITLED");
  };
  const asked = await askStudentTutor({
    studentId: STUDENT,
    mode: "allowlist",
    request: request(),
    documents: TUTOR_ANSWER_TEACHING_FIXTURES,
    config: config(),
    provider: counted.provider,
    store,
    operationId: OPERATION,
  });
  assert.equal(asked.ok, false);
  if (!asked.ok) assert.equal(asked.error, "forbidden");
  assert.equal(counted.calls(), 0);
});

test("syllabus-only evidence on the allowlist uses a labelled supplementary explanation", async () => {
  const counted = counting("ok");
  const store = new MemoryStudentTutorStore(5);
  const asked = await askStudentTutor({
    studentId: STUDENT,
    mode: "allowlist",
    request: request(),
    documents: [TUTOR_ANSWER_TEACHING_FIXTURES[1]],
    config: config(),
    provider: counted.provider,
    store,
    operationId: OPERATION,
  });
  assert.equal(asked.ok, true);
  if (!asked.ok) return;
  assert.equal(asked.result.status, "answered");
  assert.equal(asked.result.answerMode, "supplementary_explanation");
  assert.equal(asked.result.citations.length, 0);
  assert.equal(asked.result.providerCalled, true);
  assert.equal(counted.calls(), 1);
  assert.equal(store.runs.length, 1);
  assert.equal(store.allowance.length, 1);
});

test("syllabus-only evidence without supplementary remains insufficient and free", async () => {
  const counted = counting("ok");
  const store = new MemoryStudentTutorStore(5);
  // mode "on" does not enable Stage A supplementary explanations.
  const asked = await askStudentTutor({
    studentId: STUDENT,
    mode: "on",
    request: request(),
    documents: [
      {
        ...TUTOR_ANSWER_TEACHING_FIXTURES[1],
        documentTitle: "Plant nutrition syllabus",
        provenanceLabel: "School syllabus",
        bodyText: "Learners should describe how plants make food.",
      },
    ],
    config: config(),
    provider: counted.provider,
    store,
    operationId: OPERATION,
  });
  assert.equal(asked.ok, true);
  if (!asked.ok) return;
  assert.equal(asked.result.status, "insufficient_evidence");
  assert.equal(asked.result.insufficientReason, "syllabus_only");
  assert.equal(asked.result.providerCalled, false);
  assert.equal(counted.calls(), 0);
  assert.equal(store.runs.length, 0);
});

test("a second question is refused when the daily allowance is already reserved", async () => {
  const counted = counting("ok");
  const store = new MemoryStudentTutorStore(1);
  const [first, second] = await Promise.all([
    askStudentTutor({
      studentId: STUDENT,
      mode: "allowlist",
      request: request(TUTOR_ANSWER_SMOKE_QUESTION, OPERATION),
      documents: TUTOR_ANSWER_TEACHING_FIXTURES,
      config: config(),
      provider: counted.provider,
      store,
      operationId: OPERATION,
    }),
    askStudentTutor({
      studentId: STUDENT,
      mode: "allowlist",
      request: request("How do plants make food using light in leaves?", "33333333-3333-4333-8333-333333333334"),
      documents: TUTOR_ANSWER_TEACHING_FIXTURES,
      config: config(),
      provider: counted.provider,
      store,
      operationId: "33333333-3333-4333-8333-333333333334",
    }),
  ]);
  const results = [first, second];
  assert.equal(results.filter((item) => item.ok).length, 1);
  assert.equal(results.some((item) => !item.ok && item.error === "limit"), true);
  assert.equal(store.runs.length, 1);
  assert.equal(counted.calls(), 1);
});

test("a timeout stays unknown and a retry does not call the provider again", async () => {
  const counted = counting("timeout");
  const store = new MemoryStudentTutorStore(5);
  const first = await askStudentTutor({
    studentId: STUDENT,
    mode: "allowlist",
    request: request(),
    documents: TUTOR_ANSWER_TEACHING_FIXTURES,
    config: config(),
    provider: counted.provider,
    store,
    operationId: OPERATION,
  });
  const second = await askStudentTutor({
    studentId: STUDENT,
    mode: "allowlist",
    request: request(),
    documents: TUTOR_ANSWER_TEACHING_FIXTURES,
    config: config(),
    provider: counted.provider,
    store,
    operationId: OPERATION,
  });
  assert.equal(first.ok, false);
  assert.equal(second.ok, false);
  if (!first.ok) assert.equal(first.error, "timeout");
  if (!second.ok) assert.equal(second.error, "unknown_outcome");
  assert.equal(store.runs[0]?.status, "unknown");
  assert.equal(counted.calls(), 1);
});

test("a failed completion write is retried without a second provider call", async () => {
  const counted = counting("ok");
  const store = new MemoryStudentTutorStore(5);
  store.completeFailures = 1;
  const asked = await askStudentTutor({
    studentId: STUDENT,
    mode: "allowlist",
    request: request(),
    documents: TUTOR_ANSWER_TEACHING_FIXTURES,
    config: config(),
    provider: counted.provider,
    store,
    operationId: OPERATION,
  });
  assert.equal(asked.ok, true);
  assert.equal(counted.calls(), 1);
  assert.equal(store.usage.length, 1);
  assert.equal(store.runs[0]?.status, "succeeded");
});

test("an invalid citation is dropped and no title is invented", async () => {
  const counted = counting("bad_citation");
  const store = new MemoryStudentTutorStore(5);
  const asked = await askStudentTutor({
    studentId: STUDENT,
    mode: "allowlist",
    request: request(),
    documents: TUTOR_ANSWER_TEACHING_FIXTURES,
    config: config(),
    provider: counted.provider,
    store,
    operationId: OPERATION,
  });
  assert.equal(asked.ok, false);
  if (!asked.ok) assert.equal(asked.error, "invalid_output");
  const rebuilt = studentResultFromRun(TUTOR_ANSWER_TEACHING_FIXTURES, {
    runId: OPERATION,
    status: "succeeded",
    resumed: true,
    answerStatus: "answered",
    answerText: "Invented answer with a forged citation.",
    citationIds: ["not-a-real-passage"],
    externalCitations: [],
    insufficientReason: null,
    errorCode: null,
    providerCalled: true,
  });
  assert.equal(rebuilt, null);
});

test("expansion and the answer share one operation and two usage rows", async () => {
  let calls = 0;
  const provider: TheoryAssessmentProvider = {
    id: "fake",
    model: "fake-tutor-v1",
    async assess({ user }) {
      calls += 1;
      const body = JSON.parse(user) as { instruction?: string; passages?: { id: string; text?: string }[] };
      if (body.instruction?.includes("search phrases")) {
        return {
          ok: true,
          usage: { inputTokens: 8, outputTokens: 8, cachedInputTokens: 0 },
          content: JSON.stringify({ phrases: ["plants make food using light"] }),
        };
      }
      const first = body.passages?.[0];
      return {
        ok: true,
        usage: { inputTokens: 12, outputTokens: 12, cachedInputTokens: 0 },
        content: JSON.stringify({
          status: "answered",
          answer: `From the approved note: ${String(first?.text ?? "").slice(0, 160)}`,
          citationIds: first?.id ? [first.id] : [],
        }),
      };
    },
  };
  const store = new MemoryStudentTutorStore(5);
  const asked = await askStudentTutor({
    studentId: STUDENT,
    mode: "allowlist",
    request: request("How do green organisms manufacture nourishment from sunshine?"),
    documents: TUTOR_ANSWER_TEACHING_FIXTURES,
    config: config(true),
    provider,
    store,
    operationId: OPERATION,
  });
  assert.equal(asked.ok, true);
  if (asked.ok) {
    assert.equal(asked.result.answerMode, "source_supported");
    assert.equal(asked.result.answerVerified, false);
    assert.equal(asked.result.citations[0]?.documentTitle, "Synthetic plant teaching note");
  }
  assert.equal(store.runs.length, 1);
  assert.equal(store.allowance.length, 1);
  assert.deepEqual(
    store.usage.map((row) => row.stage),
    ["expansion", "answer"],
  );
  assert.equal(calls, 2);
  await askStudentTutor({
    studentId: STUDENT,
    mode: "allowlist",
    request: request("How do green organisms manufacture nourishment from sunshine?"),
    documents: TUTOR_ANSWER_TEACHING_FIXTURES,
    config: config(true),
    provider,
    store,
    operationId: OPERATION,
  });
  assert.equal(calls, 2);
});

test("a general launch excludes the synthetic plant note", () => {
  assert.equal(isSyntheticTutorFixture(TUTOR_ANSWER_TEACHING_FIXTURES[0]), true);
  assert.equal(documentsForStudentPilot(TUTOR_ANSWER_TEACHING_FIXTURES, "on").some((item) => item.sectionId === "fixture-teach-1"), false);
  assert.equal(documentsForStudentPilot([realNote()], "on").length, 1);
});

test("another feature's recorded usage shares the one daily allowance", async () => {
  const counted = counting("ok");
  const store = new MemoryStudentTutorStore(1);
  store.otherFeatureUnits = 1;
  const asked = await askStudentTutor({
    studentId: STUDENT,
    mode: "allowlist",
    request: request(),
    documents: TUTOR_ANSWER_TEACHING_FIXTURES,
    config: config(),
    provider: counted.provider,
    store,
    operationId: OPERATION,
  });
  assert.equal(asked.ok, false);
  if (!asked.ok) assert.equal(asked.error, "limit");
  assert.equal(counted.calls(), 0);
  assert.equal(store.allowance.length, 0);
});

test("retrieval uses the full scope search rather than a truncated candidate list", async () => {
  const fillers = Array.from({ length: 40 }, (_, index) => ({
    ...realNote(),
    sectionId: `filler-${index}`,
    documentTitle: `A filler ${String(index).padStart(2, "0")}`,
    bodyText: "Coastal erosion moves sediment along the shore.",
    sectionOrder: index,
  }));
  const late = {
    ...realNote(),
    sectionId: "late-teach",
    documentTitle: "Z photosynthesis note",
    bodyText: "Plants make food using light in their leaves.",
    sectionOrder: 40,
    pageStart: 12,
    pageEnd: 13,
  };
  const question = "How do green organisms manufacture nourishment from sunshine?";
  let calls = 0;
  const provider: TheoryAssessmentProvider = {
    id: "fake",
    model: "fake-tutor-v1",
    async assess({ user }) {
      calls += 1;
      const body = JSON.parse(user) as { instruction?: string; passages?: { id: string; text?: string }[] };
      if (body.instruction?.includes("search phrases")) {
        return { ok: true, usage: { inputTokens: 8, outputTokens: 8, cachedInputTokens: 0 }, content: JSON.stringify({ phrases: ["plants make food using light"] }) };
      }
      const first = body.passages?.[0];
      return {
        ok: true,
        usage: { inputTokens: 12, outputTokens: 12, cachedInputTokens: 0 },
        content: JSON.stringify({
          status: "answered",
          answer: `From the approved note: ${String(first?.text ?? "").slice(0, 160)}`,
          citationIds: first?.id ? [first.id] : [],
        }),
      };
    },
  };
  const store = new MemoryStudentTutorStore(5);
  const asked = await askStudentTutor({
    studentId: STUDENT,
    mode: "allowlist",
    request: request(question),
    documents: fillers,
    search: searchFromDocuments([late, ...fillers], request(question)),
    config: config(true),
    provider,
    store,
    operationId: OPERATION,
  });
  assert.equal(asked.ok, true);
  if (!asked.ok) return;
  assert.equal(asked.result.answerMode, "source_supported");
  assert.equal(asked.result.citations[0]?.documentTitle, "Z photosynthesis note");
  assert.equal(asked.result.citations[0]?.pageStart, 12);
  assert.equal(asked.result.citations[0]?.pageEnd, 13);
  assert.equal(store.allowance.length, 1);
  assert.equal(calls, 2);
});

test("a withdrawn citation is not replayed as support for the saved answer", async () => {
  const counted = counting("ok");
  const store = new MemoryStudentTutorStore(5);
  const first = await askStudentTutor({
    studentId: STUDENT,
    mode: "allowlist",
    request: request(),
    documents: TUTOR_ANSWER_TEACHING_FIXTURES,
    config: config(),
    provider: counted.provider,
    store,
    operationId: OPERATION,
  });
  assert.equal(first.ok, true);
  const withdrawn = TUTOR_ANSWER_TEACHING_FIXTURES.map((document) =>
    document.resourceKind === "teaching_explanation" ? { ...document, status: "withdrawn" as const } : document,
  );
  const replay = await askStudentTutor({
    studentId: STUDENT,
    mode: "allowlist",
    request: request(),
    documents: withdrawn,
    config: config(),
    provider: counted.provider,
    store,
    operationId: OPERATION,
  });
  assert.equal(replay.ok, false);
  if (!replay.ok) assert.equal(replay.error, "unavailable");
  assert.equal(counted.calls(), 1);
  assert.equal(store.allowance.length, 1);
});

test("an expansion completion retry does not call the provider again", async () => {
  let calls = 0;
  const provider: TheoryAssessmentProvider = {
    id: "fake",
    model: "fake-tutor-v1",
    async assess({ user }) {
      calls += 1;
      const body = JSON.parse(user) as { instruction?: string; passages?: { id: string }[] };
      if (body.instruction?.includes("search phrases")) {
        return { ok: true, usage: { inputTokens: 8, outputTokens: 8, cachedInputTokens: 0 }, content: JSON.stringify({ phrases: ["plants make food using light"] }) };
      }
      return {
        ok: true,
        usage: { inputTokens: 12, outputTokens: 12, cachedInputTokens: 0 },
        content: JSON.stringify({ status: "answered", answer: "From the approved note.", citationIds: [body.passages?.[0]?.id] }),
      };
    },
  };
  const store = new MemoryStudentTutorStore(5);
  store.expansionCompleteFailures = 1;
  const asked = await askStudentTutor({
    studentId: STUDENT,
    mode: "allowlist",
    request: request("How do green organisms manufacture nourishment from sunshine?"),
    documents: TUTOR_ANSWER_TEACHING_FIXTURES,
    config: config(true),
    provider,
    store,
    operationId: OPERATION,
  });
  assert.equal(asked.ok, true);
  assert.equal(calls, 2);
  assert.equal(store.allowance.length, 1);
  assert.equal(store.usage.filter((row) => row.stage === "expansion").length, 1);
});

test("an unknown expansion is not sent again and keeps its diagnostic", async () => {
  let calls = 0;
  const provider: TheoryAssessmentProvider = {
    id: "fake",
    model: "fake-tutor-v1",
    async assess() {
      calls += 1;
      const error = new Error("aborted");
      error.name = "AbortError";
      throw error;
    },
  };
  const store = new MemoryStudentTutorStore(5);
  const question = "How do green organisms manufacture nourishment from sunshine?";
  const first = await askStudentTutor({
    studentId: STUDENT,
    mode: "allowlist",
    request: request(question),
    documents: TUTOR_ANSWER_TEACHING_FIXTURES,
    config: config(true),
    provider,
    store,
    operationId: OPERATION,
  });
  const second = await askStudentTutor({
    studentId: STUDENT,
    mode: "allowlist",
    request: request(question),
    documents: TUTOR_ANSWER_TEACHING_FIXTURES,
    config: config(true),
    provider,
    store,
    operationId: OPERATION,
  });
  assert.equal(first.ok, false);
  assert.equal(second.ok, false);
  if (!second.ok) assert.equal(second.error, "unknown_outcome");
  assert.equal(calls, 1);
  assert.equal(store.stages.get(OPERATION)?.expansion?.errorCode, "provider_error");
  assert.equal(store.allowance.length, 1);
});

test("general launch does not answer from the synthetic plant note", async () => {
  const counted = counting("ok");
  const store = new MemoryStudentTutorStore(5);
  const asked = await askStudentTutor({
    studentId: STUDENT,
    mode: "on",
    request: request(),
    documents: TUTOR_ANSWER_TEACHING_FIXTURES,
    config: config(),
    provider: counted.provider,
    store,
    operationId: OPERATION,
  });
  assert.equal(counted.calls(), 0);
  assert.equal(store.runs.length, 0);
  assert.equal(asked.ok, true);
  if (asked.ok) assert.equal(asked.result.providerCalled, false);
});

test("allowlist Stage A may return a labelled supplementary explanation when notes are missing", async () => {
  const counted = counting("ok");
  const store = new MemoryStudentTutorStore(5);
  const asked = await askStudentTutor({
    studentId: STUDENT,
    mode: "allowlist",
    request: request("Explain subject-verb concord in a short paragraph."),
    documents: [],
    config: config(),
    provider: counted.provider,
    store,
    operationId: OPERATION,
  });
  assert.equal(asked.ok, true);
  assert.equal(counted.calls(), 1);
  assert.equal(store.runs.length, 1);
  assert.equal(store.allowance.length, 1);
  if (asked.ok) {
    assert.equal(asked.result.answerMode, "supplementary_explanation");
    assert.equal(asked.result.citations.length, 0);
    assert.equal(asked.result.providerCalled, true);
  }
});

test("allowlist Stage A refuses examination policy questions without a provider call", async () => {
  const counted = counting("ok");
  const store = new MemoryStudentTutorStore(5);
  const asked = await askStudentTutor({
    studentId: STUDENT,
    mode: "allowlist",
    request: request("What is the official marking scheme for the current examination?"),
    documents: TUTOR_ANSWER_TEACHING_FIXTURES,
    config: config(),
    provider: counted.provider,
    store,
    operationId: OPERATION,
  });
  assert.equal(counted.calls(), 0);
  assert.equal(store.runs.length, 0);
  assert.equal(asked.ok, true);
  if (asked.ok) {
    assert.equal(asked.result.answerMode, "insufficient_evidence");
    assert.equal(asked.result.insufficientReason, "exam_policy_unavailable");
  }
});

test("undated exam_policy with external search asks for a year before begin or providers", async () => {
  const counted = counting("ok");
  const store = new MemoryStudentTutorStore(5);
  const searchCalls = { n: 0 };
  const undated = "What are the official WASSCE rules about mobile phones in the examination hall?";
  const asked = await askStudentTutor({
    studentId: STUDENT,
    mode: "allowlist",
    request: request(undated),
    documents: [],
    config: config(),
    provider: counted.provider,
    store,
    operationId: OPERATION,
    external: enabledExternal(searchCalls),
  });
  assert.equal(asked.ok, true);
  assert.equal(counted.calls(), 0);
  assert.equal(searchCalls.n, 0);
  assert.equal(store.runs.length, 0);
  assert.equal(store.allowance.length, 0);
  if (asked.ok) {
    assert.equal(asked.result.insufficientReason, "exam_period_unclear");
    assert.equal(asked.result.providerCalled, false);
    assert.equal(asked.result.answer, null);
  }
});

test("same-day Stage A model_insufficient does not block undated exam_policy year prompt", async () => {
  const counted = counting("ok");
  const store = new MemoryStudentTutorStore(5);
  const searchCalls = { n: 0 };
  const undated = "What are the official WASSCE rules about mobile phones in the examination hall?";
  const { createHash } = await import("node:crypto");
  const oldHash = createHash("sha256").update(undated.toLocaleLowerCase("en")).digest("hex");
  store.runs.push({
    runId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    studentId: STUDENT,
    status: "succeeded",
    resumed: false,
    answerStatus: "insufficient_evidence",
    answerText: null,
    citationIds: [],
    externalCitations: [],
    insufficientReason: "model_insufficient",
    errorCode: null,
    providerCalled: true,
    questionHash: oldHash,
    scopeKey: `GH|wassce|${TUTOR_ANSWER_FIXTURE_SUBJECT}|shs|en`,
    provider: "fake",
    model: "fake-tutor-v1",
    outcomeHash: "old",
    createdAt: Date.now(),
  });
  store.allowance.push(STUDENT);
  assert.equal(
    isObsoleteStageAPolicyReplay({
      question: undated,
      subjectId: TUTOR_ANSWER_FIXTURE_SUBJECT,
      allowExternalSearch: true,
      answerStatus: "insufficient_evidence",
      insufficientReason: "model_insufficient",
    }),
    true,
  );
  assert.match(TUTOR_EXAM_POLICY_QUESTION_HASH_PREFIX, /^b2-exam-policy-v2:/);
  const asked = await askStudentTutor({
    studentId: STUDENT,
    mode: "allowlist",
    request: request(undated, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"),
    documents: [],
    config: config(),
    provider: counted.provider,
    store,
    operationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    external: enabledExternal(searchCalls),
  });
  assert.equal(asked.ok, true);
  assert.equal(counted.calls(), 0);
  assert.equal(searchCalls.n, 0);
  assert.equal(store.runs.length, 1);
  assert.equal(store.runs[0]?.insufficientReason, "model_insufficient");
  if (asked.ok) {
    assert.equal(asked.result.insufficientReason, "exam_period_unclear");
    assert.equal(asked.result.providerCalled, false);
  }
});

test("b2-exam-policy-v2 hash does not resume earlier external_no_official_evidence finals", async () => {
  const counted = counting("ok");
  const store = new MemoryStudentTutorStore(5);
  const searchCalls = { n: 0 };
  const dated =
    "For Ghana WASSCE private candidates in 2026, what are the official rules about taking mobile phones into the examination hall?";
  const { createHash } = await import("node:crypto");
  const obsoleteHash = createHash("sha256").update(`b2-exam-policy-v1:${dated.toLocaleLowerCase("en")}`).digest("hex");
  const currentHash = createHash("sha256")
    .update(`${TUTOR_EXAM_POLICY_QUESTION_HASH_PREFIX}${dated.toLocaleLowerCase("en")}`)
    .digest("hex");
  assert.notEqual(obsoleteHash, currentHash);
  store.runs.push({
    runId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    studentId: STUDENT,
    status: "succeeded",
    resumed: false,
    answerStatus: "insufficient_evidence",
    answerText: null,
    citationIds: [],
    externalCitations: [],
    insufficientReason: "external_no_official_evidence",
    errorCode: null,
    providerCalled: false,
    questionHash: obsoleteHash,
    scopeKey: `GH|wassce|${TUTOR_ANSWER_FIXTURE_SUBJECT}|shs|en`,
    provider: "fake",
    model: "fake-tutor-v1",
    outcomeHash: "old-b2",
    createdAt: Date.now(),
  });
  store.allowance.push(STUDENT);
  assert.equal(
    isObsoleteStageAPolicyReplay({
      question: dated,
      subjectId: TUTOR_ANSWER_FIXTURE_SUBJECT,
      allowExternalSearch: true,
      answerStatus: "insufficient_evidence",
      insufficientReason: "external_no_official_evidence",
    }),
    false,
  );
  const external = enabledExternal(searchCalls);
  external.fetchPage = async () => ({ ok: false, reason: "skipped_in_unit_test" });
  const asked = await askStudentTutor({
    studentId: STUDENT,
    mode: "allowlist",
    request: request(dated, "dddddddd-dddd-4ddd-8ddd-dddddddddddd"),
    documents: [],
    config: config(),
    provider: counted.provider,
    store,
    operationId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    external,
  });
  assert.equal(asked.ok, true);
  assert.equal(searchCalls.n, 1);
  assert.equal(store.runs.length, 2);
  assert.equal(store.runs[0]?.insufficientReason, "external_no_official_evidence");
  assert.equal(store.runs[1]?.questionHash, currentHash);
});
