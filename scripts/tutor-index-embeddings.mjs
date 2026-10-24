/**
 * Index approved tutor chunks.
 * Local execution is the default. A hosted database also requires --hosted-project
 * set to that project's exact 20-character reference. Dry-run is the default:
 * it only reads, and it prints the target, scope and planned chunk count.
 * --subject is the approved source's subject id. Do not use a fixture id.
 *
 *   node --experimental-strip-types scripts/tutor-index-embeddings.mjs --country=GH --curriculum=wassce --subject=<subject-id> --level=shs --language=en --kind=teaching_explanation
 *
 * Hosted dry-run, after migration 065 is applied on that project:
 *
 *   node --experimental-strip-types scripts/tutor-index-embeddings.mjs --hosted-project=poykjcgbbjgbvzacyemm --country=GH --curriculum=wassce --subject=<subject-id> --level=shs --language=en --kind=teaching_explanation
 *
 * A local model writes only when --max-chunks is set. It does not need an API key
 * or --confirm-spend. A hosted database still needs --hosted-project,
 * --confirm-spend and --max-chunks. OpenAI still needs --confirm-spend.
 * DeepSeek is not an embedding provider.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  embeddingScopeKey,
  chunkNeedsEmbedding,
  emptyEmbeddingIndexProgress,
  indexEmbeddingChunks,
  parseEmbeddingIndexArgs,
  resolveEmbeddingIndexTarget,
  resolveEmbeddingIndexWrite,
} from "../src/lib/tutor/knowledge/index-embeddings.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const parsed = parseEmbeddingIndexArgs(process.argv.slice(2));
if (!parsed.ok) {
  console.error(parsed.message);
  process.exit(parsed.exitCode);
}

if (!parsed.confirmSpend && !parsed.scope) {
  console.log(JSON.stringify({ dryRun: true, readOnly: true, connected: false, spent: false, target: null, projectRef: null, scope: null, planned: 0 }));
  process.exit(0);
}

function loadEnvLocal() {
  const file = path.join(root, ".env.local");
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match || match[1].startsWith("#")) continue;
    if (process.env[match[1]]) continue;
    let value = match[2] ?? "";
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[match[1]] = value;
  }
}

const databaseUrlFromProcess = Boolean(process.env.TUTOR_EMBEDDING_DATABASE_URL);
loadEnvLocal();
const databaseUrl = process.env.TUTOR_EMBEDDING_DATABASE_URL ?? "";
const databaseUrlSource = databaseUrlFromProcess ? "process" : "env.local";
const target = resolveEmbeddingIndexTarget(databaseUrl, parsed.hostedProject);
if (!target.ok) {
  console.error(target.message);
  process.exit(2);
}

const { parseTutorEmbeddingConfig } = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/embedding-provider.ts")).href);
const { localEmbeddingLanguageAllowed } = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/local-embedding-model.ts")).href);
let providerConfig;
try {
  providerConfig = parseTutorEmbeddingConfig(process.env, { requireApiKey: false });
} catch (error) {
  console.error(error instanceof Error ? error.message : "Invalid embedding configuration.");
  process.exit(2);
}
const provider = providerConfig.enabled ? providerConfig.provider : "off";
const scope = parsed.scope;
const writeDecision = resolveEmbeddingIndexWrite({
  provider,
  target: target.target,
  confirmSpend: parsed.confirmSpend,
  maxChunksSpecified: parsed.maxChunksSpecified,
});
if (writeDecision.error) {
  console.error(writeDecision.error);
  process.exit(2);
}
if (writeDecision.write && provider === "local" && !localEmbeddingLanguageAllowed(scope.languageCode)) {
  console.error("Refusing to index this language with the local embedding model. Lexical retrieval still covers it.");
  process.exit(2);
}
if (writeDecision.write && provider === "local") {
  const { localEmbeddingCacheReady } = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/local-embedding.ts")).href);
  if (!localEmbeddingCacheReady()) {
    console.error("Local embedding model is not installed. Run node --experimental-strip-types scripts/tutor-embedding-model-setup.mjs");
    process.exit(2);
  }
}
if (writeDecision.write && provider === "openai" && !providerConfig.apiKey) {
  console.error("TUTOR_EMBEDDING_API_KEY is required for the OpenAI embedding provider.");
  process.exit(2);
}
const model = providerConfig.enabled ? providerConfig.model : (process.env.TUTOR_EMBEDDING_MODEL ?? "text-embedding-3-small").trim();
const dimensions = providerConfig.enabled
  ? providerConfig.dimensions
  : Number(process.env.TUTOR_EMBEDDING_DIMENSIONS ?? (model === "text-embedding-3-large" ? 3072 : 1536));
const scopeKey = embeddingScopeKey(scope, model, dimensions);
const progressPath = parsed.progressPath ?? path.join(root, "local-documents", "tutor-answer", "embedding-index-progress.json");

function readProgress() {
  if (!fs.existsSync(progressPath)) return emptyEmbeddingIndexProgress({ model, dimensions, scopeKey });
  const saved = JSON.parse(fs.readFileSync(progressPath, "utf8"));
  if (saved.scopeKey !== scopeKey || saved.model !== model || saved.dimensions !== dimensions) {
    return emptyEmbeddingIndexProgress({ model, dimensions, scopeKey });
  }
  return saved;
}

function writeProgress(progress) {
  fs.mkdirSync(path.dirname(progressPath), { recursive: true });
  fs.writeFileSync(progressPath, JSON.stringify(progress));
}

const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
// The URI is the only connection input. pg uses its user and password, and does not
// replace them with PGUSER or PGPASSWORD while those URI fields are present.
const client = new pg.Client({ connectionString: databaseUrl });
try {
  await client.connect();
} catch (error) {
  const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
  if (code === "28P01") {
    console.error(`PostgreSQL rejected the database password (28P01). The connection settings came from ${databaseUrlSource}. Verify or reset that database password.`);
  } else {
    console.error(`PostgreSQL connection failed${code ? ` (${code})` : ""}.`);
  }
  process.exit(1);
}
try {
  const progress = readProgress();
  const chunks = [];
  let after = progress.cursor;
  while (chunks.length < parsed.maxChunks) {
    await client.query("begin");
    let page = [];
    try {
      await client.query("set transaction read only");
      await client.query("set local role service_role");
      await client.query("set local statement_timeout = '3s'");
      await client.query("set local lock_timeout = '3s'");
      const listed = await client.query(
        "select public.tutor_list_approved_embedding_chunks($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as value",
        [scope.countryCode, scope.curriculumCode, scope.subjectId, scope.levelCode, scope.languageCode, scope.resourceKind, model, dimensions, after?.sectionId ?? null, after?.chunkIndex ?? null, 40],
      );
      await client.query("commit");
      page = listed.rows[0].value.chunks ?? [];
    } catch (error) {
      await client.query("rollback");
      throw error;
    }
    if (page.length === 0) break;
    for (const chunk of page) {
      after = { sectionId: chunk.sectionId, chunkIndex: chunk.chunkIndex };
      if (!chunkNeedsEmbedding(chunk, progress) || chunks.some((item) => item.sectionId === chunk.sectionId && item.chunkIndex === chunk.chunkIndex)) continue;
      chunks.push(chunk);
      if (chunks.length >= parsed.maxChunks) break;
    }
    if (page.length < 40) break;
  }

  if (!writeDecision.write) {
    console.log(JSON.stringify({
      dryRun: true,
      readOnly: true,
      connected: true,
      spent: false,
      target: target.target,
      projectRef: target.projectRef,
      provider,
      model,
      semanticRetrieval: provider === "local" ? localEmbeddingLanguageAllowed(scope.languageCode) : provider === "openai",
      scope: {
        country: scope.countryCode,
        curriculum: scope.curriculumCode,
        subject: scope.subjectId,
        level: scope.levelCode,
        language: scope.languageCode,
        kind: scope.resourceKind,
      },
      planned: chunks.length,
    }));
  } else {
    const { createTutorEmbeddingProvider } = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/embedding-provider.ts")).href);
    const config = providerConfig;
    const embeddingProvider = await createTutorEmbeddingProvider(config);
    if (!embeddingProvider) {
      console.error("Set TUTOR_EMBEDDING_PROVIDER=local before indexing. DeepSeek is not an embedding provider.");
      process.exit(2);
    }
    const result = await indexEmbeddingChunks({
      confirmSpend: true,
      maxChunks: parsed.maxChunks,
      chunks,
      progress,
      embed: (texts) => embeddingProvider.embed(texts, "passage"),
      store: async (chunk, vector) => {
        await client.query("begin");
        try {
          await client.query("set local role service_role");
          await client.query("set local statement_timeout = '3s'");
          await client.query("set local lock_timeout = '3s'");
          await client.query(
            "select public.tutor_store_section_embedding($1,$2,$3,$4,$5,$6,$7)",
            [chunk.sectionId, chunk.versionId, chunk.contentSha256, chunk.chunkIndex, chunk.chunkText, config.model, vector],
          );
          await client.query("commit");
        } catch (error) {
          await client.query("rollback");
          throw error;
        }
      },
      onProgress: writeProgress,
    });
    console.log(JSON.stringify({
      dryRun: false,
      readOnly: false,
      connected: true,
      spent: provider === "openai",
      target: target.target,
      projectRef: target.projectRef,
      embedded: result.embedded,
    }));
  }
} finally {
  await client.end();
}
