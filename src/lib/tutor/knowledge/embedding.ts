/**
 * Revision-locked embedding helpers. A cosine score chooses passages. It is not answer confidence.
 * DeepSeek's chat API is not an embedding provider. See embedding-provider.ts.
 */

import { createHash } from "node:crypto";

import {
  TUTOR_EMBEDDING_CHUNK_CHARS,
  TUTOR_EMBEDDING_DIMENSIONS_MAX,
  TUTOR_EMBEDDING_DIMENSIONS_MIN,
  TUTOR_EMBEDDING_MIN_COSINE,
} from "./limits.ts";

export type TutorEmbeddingHit = {
  sectionId: string;
  versionId: string;
  contentSha256: string;
  /** Original chunk text that was embedded. Not a fresh slice of the current section. */
  chunkText: string;
  similarity: number;
};

/** Same 700-character slices as tutor_knowledge_chunks in migration 065. */
export function tutorKnowledgeChunks(body: string) {
  const chunks: { chunkIndex: number; chunkText: string }[] = [];
  for (let at = 0; at < body.length && chunks.length <= 40; at += TUTOR_EMBEDDING_CHUNK_CHARS) {
    chunks.push({ chunkIndex: chunks.length, chunkText: body.slice(at, at + TUTOR_EMBEDDING_CHUNK_CHARS) });
  }
  return chunks;
}

/** Same bytes as encode(sha256(convert_to(body, 'UTF8')), 'hex') in Postgres. */
export function hashTutorSectionBody(body: string) {
  return createHash("sha256").update(body, "utf8").digest("hex");
}

export function tutorCosine(left: readonly number[], right: readonly number[]) {
  if (left.length < TUTOR_EMBEDDING_DIMENSIONS_MIN || left.length > TUTOR_EMBEDDING_DIMENSIONS_MAX) return null;
  if (left.length !== right.length) return null;
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index] ?? Number.NaN;
    const b = right[index] ?? Number.NaN;
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    dot += a * b;
    leftNorm += a * a;
    rightNorm += b * b;
  }
  if (leftNorm === 0 || rightNorm === 0) return null;
  return dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm));
}

export function embeddingHitFromVectors(input: {
  sectionId: string;
  versionId: string;
  body: string;
  storedSha256: string;
  queryVector: readonly number[];
  sectionVector: readonly number[];
  minCosine?: number;
}): TutorEmbeddingHit | null {
  if (input.storedSha256 !== hashTutorSectionBody(input.body)) return null;
  const similarity = tutorCosine(input.queryVector, input.sectionVector);
  if (similarity == null || similarity < (input.minCosine ?? TUTOR_EMBEDDING_MIN_COSINE)) return null;
  return {
    sectionId: input.sectionId,
    versionId: input.versionId,
    contentSha256: input.storedSha256,
    chunkText: input.body,
    similarity,
  };
}
