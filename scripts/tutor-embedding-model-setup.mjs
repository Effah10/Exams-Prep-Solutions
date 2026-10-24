/**
 * Download the pinned local embedding weights into local-documents.
 * This is the only command that fetches the model. Tests and student
 * requests do not.
 *
 *   node --experimental-strip-types scripts/tutor-embedding-model-setup.mjs
 */
import { pathToFileURL } from "node:url";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { downloadLocalEmbeddingModel } = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/local-embedding.ts")).href);

try {
  const result = await downloadLocalEmbeddingModel();
  console.log(JSON.stringify({ ...result, downloaded: true }));
} catch (error) {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("not installed") || message.includes("timed out")) console.error(message);
  else console.error("Local embedding model download failed.");
  process.exit(1);
}
