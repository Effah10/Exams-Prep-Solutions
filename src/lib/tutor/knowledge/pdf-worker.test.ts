import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";

import { resolveTutorPdfWorker, tutorPdfWorkerSrc } from "./pdf-worker.ts";

test("legacy pdf.worker.mjs resolves from the installed pdfjs-dist package", () => {
  const resolved = resolveTutorPdfWorker();
  assert.equal(resolved.ok, true);
  if (!resolved.ok) return;
  assert.equal(existsSync(resolved.path), true);
  assert.match(resolved.path, /pdf\.worker\.mjs$/);
  assert.match(resolved.workerSrc, /^file:/);
  assert.equal(tutorPdfWorkerSrc(), resolved.workerSrc);
});
