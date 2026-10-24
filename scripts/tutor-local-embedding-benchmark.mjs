/**
 * Rank the pinned local model on synthetic passages.
 * The model files must already be cached. This command does not download them
 * and does not connect to a database.
 *
 *   node --experimental-strip-types scripts/tutor-local-embedding-benchmark.mjs
 */
import { pathToFileURL } from "node:url";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const modelModule = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/local-embedding.ts")).href);
const cases = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/local-embedding-benchmark.ts")).href);
const { LOCAL_EMBEDDING_MIN_COSINE } = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/local-embedding-model.ts")).href);

if (!modelModule.localEmbeddingCacheReady()) {
  console.error("Local embedding model is not installed. Run node --experimental-strip-types scripts/tutor-embedding-model-setup.mjs");
  process.exit(2);
}

const samples = [];
const sampler = setInterval(() => samples.push(process.memoryUsage().rss), 100);
const provider = modelModule.createLocalEmbeddingProvider();
let loadMs = 0;
const passageVectors = new Map();
let firstQueryMs = 0;
const warm = [];

try {
  const loadStarted = Date.now();
  await modelModule.loadLocalEmbeddingModel();
  loadMs = Date.now() - loadStarted;
  for (const passage of cases.LOCAL_BENCHMARK_PASSAGES) {
    const started = Date.now();
    const [vector] = await provider.embed([passage.text], "passage");
    const elapsed = Date.now() - started;
    if (passageVectors.size === 0) firstQueryMs = elapsed;
    else warm.push(elapsed);
    passageVectors.set(passage.id, vector);
  }

  const rankings = [];
  for (const item of cases.LOCAL_BENCHMARK_CASES) {
    const passages = cases.LOCAL_BENCHMARK_PASSAGES.filter((passage) => passage.language === item.language);
    const started = Date.now();
    const [queryVector] = await provider.embed([item.query], "query");
    warm.push(Date.now() - started);
    rankings.push(cases.rankLocalBenchmarkCase({
      item,
      passages: passages.map((passage) => ({ id: passage.id, vector: passageVectors.get(passage.id) })),
      queryVector,
      minCosine: LOCAL_EMBEDDING_MIN_COSINE,
    }));
  }

  const concurrentStarted = Date.now();
  await Promise.all([1, 2, 3, 4].map((item) => provider.embed([`warmup ${item}`], "query")));
  const concurrentMs = Date.now() - concurrentStarted;
  const warmQueryMs = warm.length ? Math.round(warm.reduce((sum, value) => sum + value, 0) / warm.length) : null;

  console.log(JSON.stringify({
    model: provider.model,
    dimensions: 384,
    minCosine: LOCAL_EMBEDDING_MIN_COSINE,
    downloadBytes: modelModule.localEmbeddingCacheBytes(),
    loadMs,
    firstQueryMs,
    coldStartMs: loadMs + firstQueryMs,
    warmQueryMs,
    peakRssBytes: samples.length ? Math.max(...samples) : process.memoryUsage().rss,
    concurrentQueries: 4,
    concurrentMs,
    maxInFlight: provider.maxInFlight(),
    languages: cases.assessLocalBenchmarkLanguages(rankings),
    note: "One laptop process. This is not a capacity estimate for 60000 users.",
  }));
} catch (error) {
  const message = error instanceof Error ? error.message : "";
  const safe = message.replace(/https?:\/\/\S+/g, "[url]").slice(0, 300);
  console.error(safe || "Local embedding benchmark failed.");
  process.exit(1);
} finally {
  clearInterval(sampler);
}
