import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  LOCAL_EMBEDDING_MODEL_ID,
  LOCAL_EMBEDDING_MODEL_PATTERN,
  localEmbeddingText,
  normalizeEmbedding,
} from "./local-embedding-model.ts";
import { createEmbeddingLimiter, createLocalEmbeddingProvider, localEmbeddingCacheReady } from "./local-embedding.ts";
import { assessLocalBenchmarkLanguages, rankLocalBenchmarkCase } from "./local-embedding-benchmark.ts";
import { embeddingHitsForQuestion, parseTutorEmbeddingConfig } from "./embedding-provider.ts";
import { resolveEmbeddingIndexWrite } from "./index-embeddings.ts";

test("the local model id fits migration 065 and is not an OpenAI model", () => {
  assert.match(LOCAL_EMBEDDING_MODEL_ID, LOCAL_EMBEDDING_MODEL_PATTERN);
  assert.equal(LOCAL_EMBEDDING_MODEL_ID.includes("/"), false);
  assert.notEqual(LOCAL_EMBEDDING_MODEL_ID, "text-embedding-3-small");
  assert.deepEqual(parseTutorEmbeddingConfig({}), { enabled: false });
  const config = parseTutorEmbeddingConfig({ TUTOR_EMBEDDING_PROVIDER: "local" });
  assert.equal(config.enabled && config.provider, "local");
  if (!config.enabled || config.provider !== "local") return;
  assert.equal(config.model, LOCAL_EMBEDDING_MODEL_ID);
  assert.equal(config.dimensions, 384);
  assert.equal(config.minCosine, 0.8);
  assert.deepEqual(config.languages, ["en"]);
  assert.throws(() => parseTutorEmbeddingConfig({ TUTOR_EMBEDDING_PROVIDER: "local", TUTOR_EMBEDDING_MODEL: "text-embedding-3-small" }), /fixed/);
  assert.throws(() => parseTutorEmbeddingConfig({ TUTOR_EMBEDDING_PROVIDER: "local", TUTOR_EMBEDDING_DIMENSIONS: "1536" }), /384/);
});

test("local passages and questions use the same prefix rules", async () => {
  const seen: string[] = [];
  const vector = Array.from({ length: 384 }, (_, index) => (index === 0 ? 3 : 0));
  const provider = createLocalEmbeddingProvider({
    embedTokens: async (texts) => {
      seen.push(...texts);
      return texts.map(() => vector);
    },
  });
  const [passage] = await provider.embed(["  Chlorophyll absorbs sunlight.  "], "passage");
  const [query] = await provider.embed(["How do plants make food?"], "query");
  assert.equal(seen[0], "passage: Chlorophyll absorbs sunlight.");
  assert.equal(seen[1], "query: How do plants make food?");
  assert.equal(passage?.[0], query?.[0]);
  assert.ok(Math.abs((passage?.[0] ?? 0) - 1) < 1e-9);
  assert.equal(localEmbeddingText("passage", "x".repeat(800)).length, "passage: ".length + 700);
  assert.equal(normalizeEmbedding([1, 0, 0]), null);
  await assert.rejects(provider.embed(["missing role"]), /role/);
});

test("a language outside the measured set does not call the local model", async () => {
  let called = false;
  const hits = await embeddingHitsForQuestion({
    config: {
      enabled: true,
      provider: "local",
      model: LOCAL_EMBEDDING_MODEL_ID,
      dimensions: 384,
      minCosine: 0.72,
      languages: ["en"],
    },
    question: "Come fanno le piante?",
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: "33333333-3333-4333-8333-333333333333",
    levelCode: "shs",
    languageCode: "it",
    embed: async () => {
      called = true;
      return [];
    },
    match: async () => {
      called = true;
      return { passages: [] };
    },
  });
  assert.equal(hits, null);
  assert.equal(called, false);
});

test("local indexing writes on a local database without confirm-spend", () => {
  assert.deepEqual(resolveEmbeddingIndexWrite({
    provider: "local",
    target: "local",
    confirmSpend: false,
    maxChunksSpecified: true,
  }), { write: true, error: null });
  assert.equal(resolveEmbeddingIndexWrite({
    provider: "local",
    target: "hosted",
    confirmSpend: false,
    maxChunksSpecified: true,
  }).write, false);
  assert.equal(resolveEmbeddingIndexWrite({
    provider: "openai",
    target: "local",
    confirmSpend: false,
    maxChunksSpecified: true,
  }).write, false);
  assert.equal(resolveEmbeddingIndexWrite({
    provider: "local",
    target: "local",
    confirmSpend: false,
    maxChunksSpecified: false,
  }).write, false);
  assert.equal(resolveEmbeddingIndexWrite({
    provider: "openai",
    target: "hosted",
    confirmSpend: true,
    maxChunksSpecified: true,
  }).write, true);
});

test("the embedding limiter keeps one call in flight", async () => {
  let releaseFirst: () => void = () => {};
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const limit = createEmbeddingLimiter(1);
  let secondStarted = false;
  const first = limit(() => firstGate.then(() => "first"), 1000);
  const second = limit(async () => {
    secondStarted = true;
    return "second";
  }, 1000);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(secondStarted, false);
  releaseFirst();
  assert.equal(await first, "first");
  assert.equal(await second, "second");

  let releaseSlow: () => void = () => {};
  const slow = new Promise<void>((resolve) => {
    releaseSlow = resolve;
  });
  await assert.rejects(limit(() => slow.then(() => "late"), 20), /timed out/);
  let afterTimeout = false;
  const queued = limit(async () => {
    afterTimeout = true;
    return "after";
  }, 1000);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(afterTimeout, false);
  releaseSlow();
  assert.equal(await queued, "after");
});

test("the benchmark scorer separates a correct rank from an unsupported question", () => {
  const passages = [
    { id: "en-photosynthesis", vector: [1, 0, 0, 0, 0, 0, 0, 0] },
    { id: "en-roots", vector: [0, 1, 0, 0, 0, 0, 0, 0] },
  ];
  const direct = rankLocalBenchmarkCase({
    item: {
      id: "en-direct",
      language: "en",
      kind: "direct",
      query: "direct",
      expectedPassageId: "en-photosynthesis",
    },
    passages,
    queryVector: [1, 0, 0, 0, 0, 0, 0, 0],
  });
  const unsupported = rankLocalBenchmarkCase({
    item: {
      id: "en-unsupported",
      language: "en",
      kind: "unsupported",
      query: "unsupported",
      expectedPassageId: null,
    },
    passages,
    queryVector: [0, 0, 1, 0, 0, 0, 0, 0],
  });
  const missed = rankLocalBenchmarkCase({
    item: {
      id: "en-paraphrase",
      language: "en",
      kind: "paraphrase",
      query: "paraphrase",
      expectedPassageId: "en-photosynthesis",
    },
    passages,
    queryVector: [0, 1, 0, 0, 0, 0, 0, 0],
  });
  assert.equal(direct.pass, true);
  assert.equal(unsupported.pass, true);
  assert.equal(missed.pass, false);
  const assessed = assessLocalBenchmarkLanguages([direct, missed]);
  assert.equal(assessed.find((row) => row.language === "en")?.adequate, false);
});

test("a cache check does not create or download model files", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eps-embedding-"));
  assert.equal(localEmbeddingCacheReady(dir), false);
  fs.mkdirSync(path.join(dir, "nested"));
  fs.writeFileSync(path.join(dir, "nested", "model_int8.onnx"), "weights");
  fs.writeFileSync(path.join(dir, "tokenizer.json"), "tokens");
  assert.equal(localEmbeddingCacheReady(dir), true);
  fs.rmSync(dir, { recursive: true, force: true });
});
