import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  chunkNeedsEmbedding,
  emptyEmbeddingIndexProgress,
  indexEmbeddingChunks,
  parseEmbeddingIndexArgs,
  planEmbeddingChunks,
  resolveEmbeddingIndexTarget,
} from "./index-embeddings.ts";

const progress = emptyEmbeddingIndexProgress({ model: "text-embedding-3-small", dimensions: 8, scopeKey: "GH|wassce|subject|shs|en|teaching_explanation|text-embedding-3-small|8" });

const chunks = [
  { sectionId: "a", versionId: "v1", chunkIndex: 0, chunkText: "Already stored.", contentSha256: "aa", indexed: true },
  { sectionId: "b", versionId: "v2", chunkIndex: 0, chunkText: "Needs a vector.", contentSha256: "bb", indexed: false },
  { sectionId: "c", versionId: "v3", chunkIndex: 1, chunkText: "Second new chunk.", contentSha256: "cc", indexed: false },
];

test("dry-run plans new chunks and does not embed or store", async () => {
  let calls = 0;
  const result = await indexEmbeddingChunks({
    confirmSpend: false,
    maxChunks: 40,
    chunks,
    progress,
    embed: async () => {
      calls += 1;
      return [[1, 0, 0, 0, 0, 0, 0, 0]];
    },
    store: async () => {
      calls += 1;
    },
  });
  assert.equal(result.dryRun, true);
  assert.equal(result.embedded, 0);
  assert.deepEqual(result.planned.map((chunk) => chunk.sectionId), ["b", "c"]);
  assert.equal(calls, 0);
  assert.equal(result.progress.stored.length, 0);
});

test("already indexed revisions and saved progress are skipped", () => {
  const resumed = {
    ...progress,
    stored: [{ sectionId: "b", chunkIndex: 0, contentSha256: "bb" }],
  };
  assert.equal(chunkNeedsEmbedding(chunks[0], resumed), false);
  assert.equal(chunkNeedsEmbedding(chunks[1], resumed), false);
  const plan = planEmbeddingChunks(chunks, resumed, 40);
  assert.deepEqual(plan.planned.map((chunk) => chunk.sectionId), ["c"]);
  assert.deepEqual(plan.cursor, { sectionId: "b", chunkIndex: 0 });
});

test("confirm-spend stops at the chunk maximum and reuses a pending vector", async () => {
  const embedded: string[] = [];
  const stored: string[] = [];
  const first = await indexEmbeddingChunks({
    confirmSpend: true,
    maxChunks: 1,
    chunks,
    progress,
    embed: async (texts) => {
      embedded.push(texts[0] ?? "");
      return [[1, 0, 0, 0, 0, 0, 0, 0]];
    },
    store: async (chunk) => {
      stored.push(chunk.sectionId);
    },
  });
  assert.equal(first.embedded, 1);
  assert.deepEqual(stored, ["b"]);
  const crashed = { ...first.progress, pending: { sectionId: "c", chunkIndex: 1, contentSha256: "cc", vector: [0, 1, 0, 0, 0, 0, 0, 0] }, stored: first.progress.stored };
  const second = await indexEmbeddingChunks({
    confirmSpend: true,
    maxChunks: 1,
    chunks,
    progress: crashed,
    embed: async () => {
      embedded.push("again");
      return [[1, 0, 0, 0, 0, 0, 0, 0]];
    },
    store: async (chunk, vector) => {
      stored.push(`${chunk.sectionId}:${vector[1]}`);
    },
  });
  assert.deepEqual(embedded, ["Needs a vector."]);
  assert.deepEqual(stored, ["b", "c:1"]);
  assert.equal(second.progress.pending, null);
  assert.equal(second.progress.stored.length, 2);
});

test("hosted indexing requires the exact project reference", () => {
  const project = "poykjcgbbjgbvzacyemm";
  const direct = `postgresql://postgres:secret@db.${project}.supabase.co:5432/postgres`;
  const pooler = `postgresql://postgres.${project}:secret@aws-0-eu-central-1.pooler.supabase.com:6543/postgres`;
  const other = "postgresql://postgres:secret@db.aaaaaaaaaaaaaaaaaaaa.supabase.co:5432/postgres";
  const local = "postgresql://postgres:secret@127.0.0.1:5432/eps";
  assert.equal(resolveEmbeddingIndexTarget(direct, null).ok, false);
  assert.equal(resolveEmbeddingIndexTarget(direct, "aaaaaaaaaaaaaaaaaaaa").ok, false);
  assert.deepEqual(resolveEmbeddingIndexTarget(direct, project), { ok: true, target: "hosted", projectRef: project });
  assert.deepEqual(resolveEmbeddingIndexTarget(pooler, project), { ok: true, target: "hosted", projectRef: project });
  assert.equal(resolveEmbeddingIndexTarget(other, project).ok, false);
  assert.deepEqual(resolveEmbeddingIndexTarget(local, null), { ok: true, target: "local", projectRef: null });
  assert.equal(resolveEmbeddingIndexTarget(local, project).ok, false);
  assert.equal(resolveEmbeddingIndexTarget(`postgresql://postgres:${project}@127.0.0.1:5432/eps`, project).ok, false);
  assert.equal(resolveEmbeddingIndexTarget(`https://${project}.supabase.co`, project).ok, false);
  const spend = parseEmbeddingIndexArgs(["--confirm-spend", "--hosted-project=" + project]);
  assert.equal(spend.ok, false);
  const hosted = parseEmbeddingIndexArgs(["--hosted-project=" + project, "--max-chunks=8"]);
  assert.equal(hosted.ok && hosted.confirmSpend, false);
  assert.equal(hosted.ok && hosted.hostedProject, project);
});

test("the indexing command dry-runs without a scope and does not print a secret", () => {
  const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../scripts/tutor-index-embeddings.mjs");
  const result = spawnSync(process.execPath, ["--experimental-strip-types", script], { encoding: "utf8" });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /"dryRun":true/);
  assert.match(result.stdout, /"readOnly":true/);
  assert.match(result.stdout, /"spent":false/);
  assert.match(result.stdout, /"planned":0/);
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /sk-|TUTOR_EMBEDDING_API_KEY=|postgres:\/\//);
  const hosted = spawnSync(process.execPath, ["--experimental-strip-types", script, "--hosted-project=poykjcgbbjgbvzacyemm"], { encoding: "utf8" });
  assert.equal(hosted.status, 0);
  assert.match(hosted.stdout, /"connected":false/);
  assert.doesNotMatch(`${hosted.stdout}${hosted.stderr}`, /supabase\.co|postgres:\/\//);
});
