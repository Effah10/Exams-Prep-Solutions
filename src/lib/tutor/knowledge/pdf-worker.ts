import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const WORKER_SPEC = ["pdfjs-dist", "legacy", "build", "pdf.worker.mjs"].join("/");

export type TutorPdfWorkerResolution =
  | { ok: true; path: string; workerSrc: string; source: string }
  | { ok: false; tried: string[]; cwd: string };

/**
 * pdf.js Node "fake worker" still dynamic-imports pdf.worker.mjs beside pdf.mjs.
 * The production tracer can include pdf.mjs without the sibling worker; resolve and
 * verify the file from the installed pdfjs-dist package before getDocument runs.
 */
export function resolveTutorPdfWorker(): TutorPdfWorkerResolution {
  const tried: string[] = [];
  const cwd = process.cwd();

  try {
    const require = createRequire(import.meta.url);
    // Built dynamically so webpack cannot rewrite resolve() to a numeric module id.
    const resolved = require.resolve(WORKER_SPEC);
    tried.push(resolved);
    if (existsSync(resolved)) {
      return {
        ok: true,
        path: resolved,
        workerSrc: pathToFileURL(resolved).href,
        source: "createRequire",
      };
    }
  } catch {
    tried.push(`createRequire:${WORKER_SPEC}`);
  }

  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    for (const candidate of [
      path.join(here, "..", "..", "..", "..", "node_modules", "pdfjs-dist", "legacy", "build", "pdf.worker.mjs"),
      path.join(here, "..", "..", "..", "node_modules", "pdfjs-dist", "legacy", "build", "pdf.worker.mjs"),
      path.join(cwd, "node_modules", "pdfjs-dist", "legacy", "build", "pdf.worker.mjs"),
    ]) {
      const normalized = path.normalize(candidate);
      tried.push(normalized);
      if (existsSync(normalized)) {
        return {
          ok: true,
          path: normalized,
          workerSrc: pathToFileURL(normalized).href,
          source: "module-relative",
        };
      }
    }
  } catch {
    tried.push("import.meta.url");
  }

  return { ok: false, tried, cwd };
}

/** Absolute file URL for GlobalWorkerOptions.workerSrc. Throws TutorPdfConfigurationError when missing. */
export function tutorPdfWorkerSrc(): string {
  const resolved = resolveTutorPdfWorker();
  if (!resolved.ok) {
    throw Object.assign(new Error("pdfjs-dist legacy worker is not available"), {
      name: "TutorPdfConfigurationError",
      tried: resolved.tried,
      cwd: resolved.cwd,
    });
  }
  return resolved.workerSrc;
}
