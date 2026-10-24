import assert from "node:assert/strict";
import test from "node:test";

import { embeddingHitFromVectors, hashTutorSectionBody, tutorCosine, tutorKnowledgeChunks } from "./embedding.ts";
import { retrieveTutorAnswerEvidence } from "./retrieve.ts";
import { createOpenAIEmbeddingProvider, embeddingHitsForQuestion, parseTutorEmbeddingConfig } from "./embedding-provider.ts";

test("embedding config stays off and refuses the DeepSeek chat host", () => {
  assert.deepEqual(parseTutorEmbeddingConfig({ DEEPSEEK_API_KEY: "sk-test" }), { enabled: false });
  assert.throws(() => parseTutorEmbeddingConfig({ TUTOR_EMBEDDING_PROVIDER: "deepseek", TUTOR_EMBEDDING_API_KEY: "sk-test" }), /DeepSeek/);
  assert.throws(
    () => parseTutorEmbeddingConfig({
      TUTOR_EMBEDDING_PROVIDER: "openai",
      TUTOR_EMBEDDING_API_KEY: "sk-test",
      TUTOR_EMBEDDING_BASE_URL: "https://api.deepseek.com",
    }),
    /DeepSeek/,
  );
});

test("the OpenAI embedding provider sends only the supplied texts", async () => {
  const config = parseTutorEmbeddingConfig({
    TUTOR_EMBEDDING_PROVIDER: "openai",
    TUTOR_EMBEDDING_API_KEY: "sk-test-key",
    TUTOR_EMBEDDING_DIMENSIONS: "8",
  });
  assert.equal(config.enabled && config.provider, "openai");
  if (!config.enabled || config.provider !== "openai") return;
  let body = "";
  const provider = createOpenAIEmbeddingProvider(config, async (_url, init) => {
    body = String(init?.body ?? "");
    assert.equal((init?.headers as Record<string, string>).Authorization, "Bearer sk-test-key");
    return new Response(JSON.stringify({
      data: [{ index: 0, embedding: [1, 0, 0, 0, 0, 0, 0, 0] }],
    }));
  });
  const vectors = await provider.embed(["How do plants make food using light?"]);
  assert.equal(vectors.length, 1);
  assert.match(body, /How do plants make food using light/);
  assert.doesNotMatch(body, /sk-test-key/);
});

test("a disabled embedding config does not call the provider or the database", async () => {
  let called = false;
  const hits = await embeddingHitsForQuestion({
    config: { enabled: false },
    question: "How do plants make food using light?",
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: "22222222-2222-4222-8222-222222222222",
    levelCode: "shs",
    languageCode: "en",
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

test("a late chunk is returned instead of the opening of a long section", () => {
  const body = `${"word ".repeat(160)}LATE_MARKER sits at the end.`;
  const chunks = tutorKnowledgeChunks(body);
  assert.ok(chunks.length > 1);
  assert.equal(chunks[0].chunkText.includes("LATE_MARKER"), false);
  assert.equal(chunks[chunks.length - 1].chunkText.includes("LATE_MARKER"), true);
  const late = chunks[chunks.length - 1];
  const evidence = retrieveTutorAnswerEvidence(
    [{
      versionId: "late-version",
      sectionId: "late",
      sourceId: "late-source",
      documentTitle: "Synthetic long note",
      resourceKind: "teaching_explanation",
      sectionLabel: "Late",
      sectionOrder: 0,
      pageStart: 12,
      pageEnd: 14,
      countryCode: "GH",
      curriculumCode: "wassce",
      subjectId: "22222222-2222-4222-8222-222222222222",
      levelCode: "shs",
      languageCode: "en",
      versionNumber: 1,
      provenanceLabel: "Synthetic retrieval fixture",
      status: "approved",
      bodyText: body,
    }],
    {
      countryCode: "GH",
      curriculumCode: "wassce",
      subjectId: "22222222-2222-4222-8222-222222222222",
      levelCode: "shs",
      languageCode: "en",
      versionNumber: null,
      purpose: "teaching",
      query: "blocked drains flood",
    },
    [{
      sectionId: "late",
      versionId: "late-version",
      contentSha256: hashTutorSectionBody(late.chunkText),
      chunkText: late.chunkText,
      similarity: 0.91,
    }],
    hashTutorSectionBody,
  );
  assert.equal(evidence.teaching[0]?.text, late.chunkText);
  assert.equal(evidence.teaching[0]?.text.includes("LATE_MARKER"), true);
  assert.equal(evidence.teaching[0]?.pageStart, 12);
  assert.notEqual(evidence.teaching[0]?.similarity, undefined);
});

test("a stale body hash or a distant vector does not become a hit", () => {
  const body = "Plants make food using light in their leaves.";
  const near = embeddingHitFromVectors({
    sectionId: "plant",
    versionId: "plant-version",
    body,
    storedSha256: hashTutorSectionBody(body),
    queryVector: [1, 0, 0, 0, 0, 0, 0, 0],
    sectionVector: [1, 0, 0, 0, 0, 0, 0, 0],
  });
  assert.equal(near?.similarity, 1);
  assert.equal(tutorCosine([1, 0, 0, 0, 0, 0, 0, 0], [0, 1, 0, 0, 0, 0, 0, 0]), 0);
  assert.equal(embeddingHitFromVectors({
    sectionId: "plant",
    versionId: "plant-version",
    body,
    storedSha256: "a".repeat(64),
    queryVector: [1, 0, 0, 0, 0, 0, 0, 0],
    sectionVector: [1, 0, 0, 0, 0, 0, 0, 0],
  }), null);
});
