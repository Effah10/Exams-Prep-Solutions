/**
 * Server-side local embeddings. The model is loaded once per process.
 * Files are read from the cache. This module does not download them.
 * The setup script is the only caller allowed to fetch the weights.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  LOCAL_EMBEDDING_CONCURRENCY,
  LOCAL_EMBEDDING_DOWNLOAD_TIMEOUT_MS,
  LOCAL_EMBEDDING_DTYPE,
  LOCAL_EMBEDDING_DIMENSIONS,
  LOCAL_EMBEDDING_LOAD_TIMEOUT_MS,
  LOCAL_EMBEDDING_MAX_TOKENS,
  LOCAL_EMBEDDING_MODEL_ID,
  LOCAL_EMBEDDING_REPO,
  LOCAL_EMBEDDING_REVISION,
  LOCAL_EMBEDDING_TIMEOUT_MS,
  localEmbeddingText,
  normalizeEmbedding,
  type LocalEmbeddingRole,
} from "./local-embedding-model.ts";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

export function localEmbeddingCacheDir() {
  return path.join(repoRoot, "local-documents", "tutor-answer", "models");
}

function findNamedFile(dir: string, name: string): boolean {
  if (!fs.existsSync(dir)) return false;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (findNamedFile(full, name)) return true;
    } else if (entry.name === name) {
      return true;
    }
  }
  return false;
}

export function localEmbeddingCacheReady(dir = localEmbeddingCacheDir()) {
  return findNamedFile(dir, "model_int8.onnx") && findNamedFile(dir, "tokenizer.json");
}

export function localEmbeddingCacheBytes(dir = localEmbeddingCacheDir()) {
  if (!fs.existsSync(dir)) return 0;
  let bytes = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) bytes += localEmbeddingCacheBytes(full);
    else bytes += fs.statSync(full).size;
  }
  return bytes;
}

type FeatureExtractor = {
  tokenizer?: { _tokenizerConfig?: { model_max_length?: number } };
  (texts: string[], options: { pooling: "mean"; normalize: true }): Promise<{ tolist: () => number[][] }>;
};

let remoteAllowed = false;
let loading: Promise<FeatureExtractor> | null = null;

function mirrorPinnedTokenizerFiles() {
  const modelDir = path.join(localEmbeddingCacheDir(), "Xenova", "multilingual-e5-small");
  const pinnedDir = path.join(modelDir, LOCAL_EMBEDDING_REVISION);
  for (const name of ["tokenizer.json", "tokenizer_config.json"]) {
    const source = path.join(pinnedDir, name);
    const target = path.join(modelDir, name);
    if (fs.existsSync(source) && !fs.existsSync(target)) fs.copyFileSync(source, target);
  }
}

export function allowLocalEmbeddingDownload(allowed: boolean) {
  if (loading) throw new Error("The local embedding model is already loading.");
  remoteAllowed = allowed;
}

function withTimeout<T>(work: Promise<T>, timeoutMs: number, message: string) {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function loadExtractor() {
  if (!remoteAllowed && !localEmbeddingCacheReady()) {
    throw new Error("Local embedding model is not installed.");
  }
  const { env, pipeline } = await import("@huggingface/transformers");
  env.cacheDir = localEmbeddingCacheDir();
  env.allowLocalModels = true;
  env.allowRemoteModels = remoteAllowed;
  mirrorPinnedTokenizerFiles();
  const logged = new Set<string>();
  const extractor = await pipeline("feature-extraction", LOCAL_EMBEDDING_REPO, {
    dtype: LOCAL_EMBEDDING_DTYPE,
    revision: LOCAL_EMBEDDING_REVISION,
    device: "cpu",
    local_files_only: !remoteAllowed,
    session_options: { intraOpNumThreads: 1, interOpNumThreads: 1 },
    progress_callback: (info) => {
      if (!remoteAllowed || !info || typeof info !== "object") return;
      const row = info as { status?: string; file?: string; progress?: number };
      const name = row.file?.split(/[\\/]/).pop();
      if (!name) return;
      if (row.status === "progress") {
        const percent = Math.floor((row.progress ?? 0) / 25) * 25;
        const mark = `${name}:${percent}`;
        if (!logged.has(mark)) {
          logged.add(mark);
          console.error(`${name} ${percent}%`);
        }
      } else if (row.status === "done" && !logged.has(`${name}:done`)) {
        logged.add(`${name}:done`);
        console.error(`cached ${name}`);
      }
    },
  });
  const loaded = extractor as unknown as FeatureExtractor;
  const config = loaded.tokenizer?._tokenizerConfig;
  if (config && (config.model_max_length == null || config.model_max_length > LOCAL_EMBEDDING_MAX_TOKENS)) {
    config.model_max_length = LOCAL_EMBEDDING_MAX_TOKENS;
  }
  mirrorPinnedTokenizerFiles();
  return loaded;
}

export function loadLocalEmbeddingModel(timeoutMs = LOCAL_EMBEDDING_LOAD_TIMEOUT_MS) {
  if (!loading) {
    loading = loadExtractor().catch((error: unknown) => {
      loading = null;
      throw error;
    });
  }
  return withTimeout(loading, timeoutMs, "Local embedding model load timed out.");
}

async function embedWithLoadedModel(texts: string[]) {
  const extractor = await loadLocalEmbeddingModel();
  const output = await extractor(texts, { pooling: "mean", normalize: true });
  const rows = output.tolist();
  if (rows.length !== texts.length) throw new Error("Local embedding returned the wrong number of vectors.");
  return rows;
}

export function createEmbeddingLimiter(concurrency: number) {
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error("Embedding concurrency must be at least 1.");
  }
  let active = 0;
  const waiting: Array<() => void> = [];

  async function acquire() {
    if (active >= concurrency) {
      await new Promise<void>((resolve) => waiting.push(resolve));
      return;
    }
    active += 1;
  }

  function release() {
    const next = waiting.shift();
    if (next) next();
    else active -= 1;
  }

  return async function limit<T>(run: () => Promise<T>, timeoutMs: number): Promise<T> {
    await acquire();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Local embedding timed out.")), timeoutMs);
    });
    const work = run().finally(() => {
      if (timer) clearTimeout(timer);
      release();
    });
    return Promise.race([work, timeout]);
  };
}

export function createLocalEmbeddingProvider(options?: {
  embedTokens?: (texts: readonly string[]) => Promise<number[][]>;
}) {
  const limit = createEmbeddingLimiter(LOCAL_EMBEDDING_CONCURRENCY);
  let inFlight = 0;
  let maxInFlight = 0;
  return {
    id: "local" as const,
    model: LOCAL_EMBEDDING_MODEL_ID,
    maxInFlight: () => maxInFlight,
    async embed(texts: readonly string[], role?: LocalEmbeddingRole) {
      if (role !== "query" && role !== "passage") throw new Error("Local embeddings need a query or passage role.");
      if (texts.length < 1 || texts.length > 4) throw new Error("Embedding batch is out of range.");
      const prepared = texts.map((text) => localEmbeddingText(role, text));
      if (!options?.embedTokens) await loadLocalEmbeddingModel();
      return limit(async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        try {
          const rows = options?.embedTokens ? await options.embedTokens(prepared) : await embedWithLoadedModel(prepared);
          if (rows.length !== prepared.length) throw new Error("Local embedding returned the wrong number of vectors.");
          return rows.map((vector) => {
            const normalized = normalizeEmbedding(vector);
            if (!normalized) throw new Error("Local embedding returned a vector of the wrong shape.");
            return normalized;
          });
        } finally {
          inFlight -= 1;
        }
      }, LOCAL_EMBEDDING_TIMEOUT_MS);
    },
  };
}

export async function downloadLocalEmbeddingModel() {
  allowLocalEmbeddingDownload(true);
  const extractor = await loadLocalEmbeddingModel(LOCAL_EMBEDDING_DOWNLOAD_TIMEOUT_MS);
  await extractor([localEmbeddingText("passage", "ready")], { pooling: "mean", normalize: true });
  return {
    model: LOCAL_EMBEDDING_MODEL_ID,
    revision: LOCAL_EMBEDDING_REVISION,
    dimensions: LOCAL_EMBEDDING_DIMENSIONS,
    bytes: localEmbeddingCacheBytes(),
    installed: localEmbeddingCacheReady(),
  };
}
