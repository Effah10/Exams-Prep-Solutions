/**
 * Plans and resumes embedding indexing. A dry run does not call the provider or the store.
 * Already indexed chunks, and chunks recorded after a successful store, are skipped.
 * A pending vector is reused after a crash between the provider call and the store.
 */

export type EmbeddingChunkWork = {
  sectionId: string;
  versionId: string;
  chunkIndex: number;
  chunkText: string;
  contentSha256: string;
  indexed: boolean;
};

export type EmbeddingIndexCursor = {
  sectionId: string;
  chunkIndex: number;
};

export type EmbeddingIndexProgress = {
  version: 1;
  model: string;
  dimensions: number;
  scopeKey: string;
  cursor: EmbeddingIndexCursor | null;
  stored: (EmbeddingIndexCursor & { contentSha256: string })[];
  pending: (EmbeddingIndexCursor & { contentSha256: string; vector: number[] }) | null;
};

export type EmbeddingIndexScope = {
  countryCode: string;
  curriculumCode: string;
  subjectId: string;
  levelCode: string;
  languageCode: string;
  resourceKind: string;
};

function flag(argv: string[], name: string) {
  const prefix = `--${name}=`;
  const arg = argv.find((item) => item.startsWith(prefix));
  return arg ? arg.slice(prefix.length).trim() : "";
}

function chunkKey(item: { sectionId: string; chunkIndex: number; contentSha256: string }) {
  return `${item.sectionId}:${item.chunkIndex}:${item.contentSha256}`;
}

export function emptyEmbeddingIndexProgress(input: { model: string; dimensions: number; scopeKey: string }): EmbeddingIndexProgress {
  return { version: 1, model: input.model, dimensions: input.dimensions, scopeKey: input.scopeKey, cursor: null, stored: [], pending: null };
}

export function embeddingScopeKey(scope: EmbeddingIndexScope, model: string, dimensions: number) {
  return [scope.countryCode, scope.curriculumCode, scope.subjectId, scope.levelCode, scope.languageCode, scope.resourceKind, model, String(dimensions)].join("|");
}

const PROJECT_REF = /^[a-z0-9]{20}$/;

export function isHostedDatabaseUrl(url: string) {
  return /supabase\.co|pooler\.supabase\.com/i.test(url);
}

export function projectRefFromDatabaseUrl(url: string) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  const direct = host.match(/^db\.([a-z0-9]{20})\.supabase\.co$/);
  if (direct?.[1]) return direct[1];
  const projectHost = host.match(/^([a-z0-9]{20})\.supabase\.co$/);
  if (projectHost?.[1]) return projectHost[1];
  if (host === "pooler.supabase.com" || host.endsWith(".pooler.supabase.com") || host.endsWith(".pooler.supabase.co")) {
    const user = decodeURIComponent(parsed.username).toLowerCase();
    return user.match(/^postgres\.([a-z0-9]{20})$/)?.[1] ?? null;
  }
  return null;
}

export function resolveEmbeddingIndexTarget(databaseUrl: string, hostedProject: string | null) {
  const requested = hostedProject?.trim().toLowerCase() ?? "";
  if (requested && !PROJECT_REF.test(requested)) {
    return { ok: false as const, message: "Refusing hosted indexing. --hosted-project must be the 20-character project reference." };
  }
  if (!databaseUrl) {
    return { ok: false as const, message: "Refusing to connect. Set TUTOR_EMBEDDING_DATABASE_URL." };
  }
  if (!isHostedDatabaseUrl(databaseUrl)) {
    if (requested) {
      return { ok: false as const, message: "Refusing to connect. --hosted-project was set but the database URL is not that hosted project." };
    }
    return { ok: true as const, target: "local" as const, projectRef: null };
  }
  let protocol = "";
  try {
    protocol = new URL(databaseUrl).protocol;
  } catch {
    protocol = "";
  }
  if (protocol !== "postgres:" && protocol !== "postgresql:") {
    return { ok: false as const, message: "Refusing to connect. TUTOR_EMBEDDING_DATABASE_URL must be the postgres connection string for that project." };
  }
  const projectRef = projectRefFromDatabaseUrl(databaseUrl);
  if (!requested) {
    return { ok: false as const, message: "Refusing a hosted database. Re-run with --hosted-project set to the exact project reference." };
  }
  if (!projectRef || projectRef !== requested) {
    return { ok: false as const, message: "Refusing a hosted database. The URL is not the project named by --hosted-project." };
  }
  return { ok: true as const, target: "hosted" as const, projectRef };
}

export function parseEmbeddingIndexArgs(argv: string[]) {
  const confirmSpend = argv.includes("--confirm-spend");
  const maxText = flag(argv, "max-chunks");
  const maxChunksSpecified = maxText.length > 0;
  const maxChunks = maxChunksSpecified ? Number(maxText) : null;
  if (confirmSpend && (maxChunks === null || !Number.isInteger(maxChunks) || maxChunks < 1 || maxChunks > 40)) {
    return { ok: false as const, exitCode: 2, message: "Refusing to spend. Re-run with --confirm-spend --max-chunks=N where N is 1 to 40." };
  }
  const scope = {
    countryCode: flag(argv, "country"),
    curriculumCode: flag(argv, "curriculum"),
    subjectId: flag(argv, "subject"),
    levelCode: flag(argv, "level"),
    languageCode: flag(argv, "language"),
    resourceKind: flag(argv, "kind"),
  };
  const scopeComplete = Object.values(scope).every((value) => value.length > 0);
  if (confirmSpend && !scopeComplete) {
    return { ok: false as const, exitCode: 2, message: "Refusing to spend. Pass --country, --curriculum, --subject, --level, --language and --kind." };
  }
  if (maxChunks !== null && (!Number.isInteger(maxChunks) || maxChunks < 1 || maxChunks > 40)) {
    return { ok: false as const, exitCode: 2, message: "Refusing to index. --max-chunks=N must be an integer from 1 to 40." };
  }
  const hostedProject = flag(argv, "hosted-project") || null;
  if (hostedProject && !PROJECT_REF.test(hostedProject.toLowerCase())) {
    return { ok: false as const, exitCode: 2, message: "Refusing hosted indexing. --hosted-project must be the 20-character project reference." };
  }
  return {
    ok: true as const,
    confirmSpend,
    maxChunksSpecified,
    maxChunks: maxChunks ?? 40,
    scope: scopeComplete ? scope : null,
    progressPath: flag(argv, "progress") || null,
    hostedProject,
  };
}

export function resolveEmbeddingIndexWrite(input: {
  provider: "off" | "openai" | "local";
  target: "local" | "hosted";
  confirmSpend: boolean;
  maxChunksSpecified: boolean;
}) {
  if (input.provider === "off") {
    if (input.confirmSpend) {
      return { write: false, error: "Set TUTOR_EMBEDDING_PROVIDER=local before indexing. DeepSeek is not an embedding provider." };
    }
    return { write: false, error: null };
  }
  if (input.target === "hosted" || input.provider === "openai") {
    if (!input.confirmSpend || !input.maxChunksSpecified) return { write: false, error: null };
    return { write: true, error: null };
  }
  if (!input.maxChunksSpecified) return { write: false, error: null };
  return { write: true, error: null };
}

export function chunkNeedsEmbedding(chunk: EmbeddingChunkWork, progress: EmbeddingIndexProgress) {
  if (chunk.indexed) return false;
  return !progress.stored.some((item) => chunkKey(item) === chunkKey(chunk));
}

export function planEmbeddingChunks(chunks: EmbeddingChunkWork[], progress: EmbeddingIndexProgress, maxChunks: number) {
  const planned: EmbeddingChunkWork[] = [];
  let cursor = progress.cursor;
  for (const chunk of chunks) {
    if (!chunkNeedsEmbedding(chunk, progress)) {
      cursor = { sectionId: chunk.sectionId, chunkIndex: chunk.chunkIndex };
      continue;
    }
    if (planned.length >= maxChunks) break;
    planned.push(chunk);
  }
  return { planned, cursor };
}

export async function indexEmbeddingChunks(input: {
  confirmSpend: boolean;
  maxChunks: number;
  chunks: EmbeddingChunkWork[];
  progress: EmbeddingIndexProgress;
  embed: (texts: readonly string[]) => Promise<number[][]>;
  store: (chunk: EmbeddingChunkWork, vector: number[]) => Promise<void>;
  onProgress?: (progress: EmbeddingIndexProgress) => void;
}) {
  if (!Number.isInteger(input.maxChunks) || input.maxChunks < 1 || input.maxChunks > 40) {
    throw new Error("Chunk maximum must be from 1 to 40.");
  }
  const { planned, cursor } = planEmbeddingChunks(input.chunks, input.progress, input.maxChunks);
  if (!input.confirmSpend) {
    return { dryRun: true, planned, embedded: 0, progress: input.progress };
  }
  let progress: EmbeddingIndexProgress = { ...input.progress, cursor, stored: [...input.progress.stored] };
  let embedded = 0;
  for (const chunk of planned) {
    const pending = progress.pending && chunkKey(progress.pending) === chunkKey(chunk) ? progress.pending : null;
    const vector = pending ? pending.vector : (await input.embed([chunk.chunkText]))[0];
    if (!vector) throw new Error("Embedding provider returned no vector.");
    progress = {
      ...progress,
      pending: { sectionId: chunk.sectionId, chunkIndex: chunk.chunkIndex, contentSha256: chunk.contentSha256, vector },
    };
    input.onProgress?.(progress);
    await input.store(chunk, vector);
    progress = {
      ...progress,
      pending: null,
      cursor: { sectionId: chunk.sectionId, chunkIndex: chunk.chunkIndex },
      stored: [...progress.stored, { sectionId: chunk.sectionId, chunkIndex: chunk.chunkIndex, contentSha256: chunk.contentSha256 }],
    };
    input.onProgress?.(progress);
    embedded += 1;
  }
  return { dryRun: false, planned, embedded, progress };
}
