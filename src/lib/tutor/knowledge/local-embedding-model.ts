/**
 * Pinned local embedding identity.
 * Weights: Xenova/multilingual-e5-small ONNX int8, revision 761b726dd34fb83930e26aab4e9ac3899aa1fa78
 * (model_int8.onnx). Base model: intfloat/multilingual-e5-small, MIT licence.
 * https://huggingface.co/intfloat/multilingual-e5-small
 * https://huggingface.co/Xenova/multilingual-e5-small
 *
 * Migration 065 stores the model as lowercase and accepts only
 * ^[a-z0-9][a-z0-9._:-]{0,63}$. The revision is part of the id so these
 * vectors cannot mix with OpenAI vectors or with a later weight file.
 * The same id, 384 dimensions, mean pooling and L2 normalisation are used
 * for passages and questions. The official E5 prefixes differ by role.
 */

export const LOCAL_EMBEDDING_REPO = "Xenova/multilingual-e5-small";
export const LOCAL_EMBEDDING_REVISION = "761b726dd34fb83930e26aab4e9ac3899aa1fa78";
export const LOCAL_EMBEDDING_DTYPE = "int8" as const;
export const LOCAL_EMBEDDING_MODEL_ID = "local.e5-small.int8.761b726";
export const LOCAL_EMBEDDING_DIMENSIONS = 384;
export const LOCAL_EMBEDDING_MAX_TOKENS = 512;
export const LOCAL_EMBEDDING_MAX_CHARS = 700;
export const LOCAL_EMBEDDING_CONCURRENCY = 1;
export const LOCAL_EMBEDDING_TIMEOUT_MS = 15_000;
export const LOCAL_EMBEDDING_LOAD_TIMEOUT_MS = 120_000;
export const LOCAL_EMBEDDING_DOWNLOAD_TIMEOUT_MS = 1_200_000;
export const LOCAL_EMBEDDING_QUERY_PREFIX = "query: ";
export const LOCAL_EMBEDDING_PASSAGE_PREFIX = "passage: ";
export const LOCAL_EMBEDDING_MODEL_PATTERN = /^[a-z0-9][a-z0-9._:-]{0,63}$/;
/**
 * Retrieval cutoff for this model only. The shared 0.72 cutoff accepted an
 * unsupported English question at 0.726 on the local benchmark. Measured
 * English matches were 0.846 to 0.953.
 */
export const LOCAL_EMBEDDING_MIN_COSINE = 0.8;

/**
 * Languages allowed to use this model for semantic retrieval.
 * The model card lists English, French and Italian. This list is the
 * measured subset. French and Italian paraphrases ranked the wrong passage,
 * so they keep lexical retrieval.
 */
export const LOCAL_EMBEDDING_RETRIEVAL_LANGUAGES = ["en"] as const;

export type LocalEmbeddingRole = "query" | "passage";

export function localEmbeddingText(role: LocalEmbeddingRole, text: string) {
  const body = text.trim().slice(0, LOCAL_EMBEDDING_MAX_CHARS);
  const prefix = role === "query" ? LOCAL_EMBEDDING_QUERY_PREFIX : LOCAL_EMBEDDING_PASSAGE_PREFIX;
  return `${prefix}${body}`;
}

export function localEmbeddingLanguageAllowed(languageCode: string) {
  const language = languageCode.trim().toLowerCase();
  return (LOCAL_EMBEDDING_RETRIEVAL_LANGUAGES as readonly string[]).includes(language);
}

export function normalizeEmbedding(vector: readonly number[]) {
  if (vector.length !== LOCAL_EMBEDDING_DIMENSIONS) return null;
  let square = 0;
  for (const value of vector) {
    if (!Number.isFinite(value)) return null;
    square += value * value;
  }
  if (square === 0) return null;
  const norm = Math.sqrt(square);
  return vector.map((value) => value / norm);
}
