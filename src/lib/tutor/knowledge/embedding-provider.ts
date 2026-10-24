/**
 * Optional embedding provider. Off unless TUTOR_EMBEDDING_PROVIDER is openai or local.
 * DeepSeek documents chat completions only (deepseek-flash, deepseek-v4-pro) at
 * https://api.deepseek.com/chat/completions. It is rejected here even if a key is present.
 * The local provider is a pinned CPU model and does not use an API key.
 * OpenAI embeddings remain available: POST https://api.openai.com/v1/embeddings.
 */

import {
  TUTOR_EMBEDDING_DIMENSIONS_MAX,
  TUTOR_EMBEDDING_DIMENSIONS_MIN,
  TUTOR_EMBEDDING_MIN_COSINE,
} from "./limits.ts";
import type { TutorEmbeddingHit } from "./embedding.ts";
import {
  LOCAL_EMBEDDING_DIMENSIONS,
  LOCAL_EMBEDDING_MIN_COSINE,
  LOCAL_EMBEDDING_MODEL_ID,
  LOCAL_EMBEDDING_RETRIEVAL_LANGUAGES,
} from "./local-embedding-model.ts";

const OPENAI_EMBEDDING_MODELS = ["text-embedding-3-small", "text-embedding-3-large", "text-embedding-ada-002"] as const;

export function parseEmbeddingHits(value: unknown): TutorEmbeddingHit[] {
  const passages = value && typeof value === "object" && "passages" in value ? value.passages : value;
  if (!Array.isArray(passages)) return [];
  return passages.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const item = row as Record<string, unknown>;
    if (
      typeof item.sectionId !== "string" ||
      typeof item.versionId !== "string" ||
      typeof item.contentSha256 !== "string" ||
      typeof item.chunkText !== "string" ||
      typeof item.similarity !== "number" ||
      !Number.isFinite(item.similarity)
    ) {
      return [];
    }
    return [{
      sectionId: item.sectionId,
      versionId: item.versionId,
      contentSha256: item.contentSha256,
      chunkText: item.chunkText,
      similarity: item.similarity,
    }];
  });
}

export type TutorEmbeddingConfig =
  | { enabled: false }
  | {
      enabled: true;
      provider: "openai";
      model: (typeof OPENAI_EMBEDDING_MODELS)[number];
      baseUrl: string;
      apiKey: string;
      dimensions: number;
      minCosine: number;
    }
  | {
      enabled: true;
      provider: "local";
      model: typeof LOCAL_EMBEDDING_MODEL_ID;
      dimensions: typeof LOCAL_EMBEDDING_DIMENSIONS;
      minCosine: number;
      languages: readonly string[];
    };

export type TutorEmbeddingProvider = {
  id: "openai" | "local";
  model: string;
  embed(texts: readonly string[], role?: "query" | "passage"): Promise<number[][]>;
};

function hostOf(baseUrl: string) {
  return new URL(baseUrl).hostname.toLowerCase();
}

export function assertEmbeddingBaseUrl(baseUrl: string) {
  const host = hostOf(baseUrl);
  if (host === "api.deepseek.com" || host.endsWith(".deepseek.com")) {
    throw new Error("DeepSeek chat API does not provide embeddings.");
  }
}

export function parseTutorEmbeddingConfig(
  env: Record<string, string | undefined>,
  options?: { requireApiKey?: boolean },
): TutorEmbeddingConfig {
  const provider = (env.TUTOR_EMBEDDING_PROVIDER ?? "off").trim().toLowerCase();
  if (provider === "" || provider === "off" || provider === "false" || provider === "0") return { enabled: false };
  if (provider === "deepseek") throw new Error("DeepSeek chat API does not provide embeddings.");
  if (provider === "local") {
    const requested = (env.TUTOR_EMBEDDING_MODEL ?? "").trim();
    if (requested && requested !== LOCAL_EMBEDDING_MODEL_ID) throw new Error("The local embedding model is fixed.");
    const requestedDimensions = (env.TUTOR_EMBEDDING_DIMENSIONS ?? "").trim();
    if (requestedDimensions && Number(requestedDimensions) !== LOCAL_EMBEDDING_DIMENSIONS) {
      throw new Error("The local embedding model has 384 dimensions.");
    }
    return {
      enabled: true,
      provider: "local",
      model: LOCAL_EMBEDDING_MODEL_ID,
      dimensions: LOCAL_EMBEDDING_DIMENSIONS,
      minCosine: LOCAL_EMBEDDING_MIN_COSINE,
      languages: LOCAL_EMBEDDING_RETRIEVAL_LANGUAGES,
    };
  }
  if (provider !== "openai") throw new Error("Unsupported tutor embedding provider.");
  const model = (env.TUTOR_EMBEDDING_MODEL ?? "text-embedding-3-small").trim();
  if (!OPENAI_EMBEDDING_MODELS.includes(model as (typeof OPENAI_EMBEDDING_MODELS)[number])) {
    throw new Error("Unsupported tutor embedding model.");
  }
  const baseUrl = (env.TUTOR_EMBEDDING_BASE_URL ?? "https://api.openai.com/v1").trim().replace(/\/$/, "");
  assertEmbeddingBaseUrl(baseUrl);
  const apiKey = (env.TUTOR_EMBEDDING_API_KEY ?? "").trim();
  if (!apiKey && options?.requireApiKey !== false) throw new Error("TUTOR_EMBEDDING_API_KEY is required when embeddings are enabled.");
  const dimensions = Number(env.TUTOR_EMBEDDING_DIMENSIONS ?? (model === "text-embedding-3-large" ? 3072 : 1536));
  if (!Number.isInteger(dimensions) || dimensions < TUTOR_EMBEDDING_DIMENSIONS_MIN || dimensions > TUTOR_EMBEDDING_DIMENSIONS_MAX) {
    throw new Error("Tutor embedding dimensions are out of range.");
  }
  return {
    enabled: true,
    provider: "openai",
    model: model as (typeof OPENAI_EMBEDDING_MODELS)[number],
    baseUrl,
    apiKey,
    dimensions,
    minCosine: TUTOR_EMBEDDING_MIN_COSINE,
  };
}

export function createOpenAIEmbeddingProvider(
  config: Extract<TutorEmbeddingConfig, { provider: "openai" }>,
  fetchImpl: typeof fetch = fetch,
): TutorEmbeddingProvider {
  return {
    id: "openai",
    model: config.model,
    async embed(texts) {
      if (texts.length < 1 || texts.length > 16) throw new Error("Embedding batch is out of range.");
      const response = await fetchImpl(`${config.baseUrl}/embeddings`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: config.model,
          input: [...texts],
          encoding_format: "float",
          dimensions: config.dimensions,
        }),
      });
      if (!response.ok) throw new Error(`Embedding provider failed with ${response.status}.`);
      const payload = (await response.json()) as { data?: { index?: number; embedding?: number[] }[] };
      const rows = [...(payload.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      if (rows.length !== texts.length) throw new Error("Embedding provider returned the wrong number of vectors.");
      return rows.map((row) => {
        const vector = row.embedding ?? [];
        if (vector.length !== config.dimensions || vector.some((value) => !Number.isFinite(value))) {
          throw new Error("Embedding provider returned a vector of the wrong shape.");
        }
        return vector;
      });
    },
  };
}

export async function createTutorEmbeddingProvider(config: TutorEmbeddingConfig): Promise<TutorEmbeddingProvider | null> {
  if (!config.enabled) return null;
  if (config.provider === "openai") return createOpenAIEmbeddingProvider(config);
  const { createLocalEmbeddingProvider } = await import("./local-embedding.ts");
  return createLocalEmbeddingProvider();
}

type MatchArgs = {
  p_country_code: string;
  p_curriculum_code: string;
  p_subject_id: string;
  p_level_code: string;
  p_language_code: string;
  p_version_number: number | null;
  p_resource_kind: "teaching_explanation";
  p_model: string;
  p_query_embedding: number[];
  p_min_cosine: number;
  p_limit: number;
};

/**
 * Embeds the question only, then asks the database for in-scope approved matches.
 * A database or provider failure returns null so lexical retrieval continues. It is not retried.
 */
export async function embeddingHitsForQuestion(input: {
  config: TutorEmbeddingConfig;
  question: string;
  countryCode: string;
  curriculumCode: string;
  subjectId: string;
  levelCode: string;
  languageCode: string;
  embed: (texts: readonly string[]) => Promise<number[][]>;
  match: (args: MatchArgs) => Promise<{ passages?: TutorEmbeddingHit[] } | null>;
}): Promise<TutorEmbeddingHit[] | null> {
  if (!input.config.enabled) return null;
  if (input.config.provider === "local" && !input.config.languages.includes(input.languageCode.trim().toLowerCase())) {
    return null;
  }
  try {
    const [queryVector] = await input.embed([input.question]);
    if (!queryVector) return null;
    const matched = await input.match({
      p_country_code: input.countryCode,
      p_curriculum_code: input.curriculumCode,
      p_subject_id: input.subjectId,
      p_level_code: input.levelCode,
      p_language_code: input.languageCode,
      p_version_number: null,
      p_resource_kind: "teaching_explanation",
      p_model: input.config.model,
      p_query_embedding: [...queryVector],
      p_min_cosine: input.config.minCosine,
      p_limit: 4,
    });
    return matched?.passages ?? null;
  } catch {
    return null;
  }
}
