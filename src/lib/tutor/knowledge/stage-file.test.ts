import assert from "node:assert/strict";
import test from "node:test";

import { TUTOR_MAX_ORIGINAL_BYTES } from "./limits.ts";
import { prepareTutorOriginal } from "./stage-file.ts";

test("a text file is accepted and an oversized PDF is refused before extraction", async () => {
  const text = await prepareTutorOriginal("notes\\culvert.txt", new TextEncoder().encode("Roots take in water."));
  assert.equal(text.ok, true);
  if (text.ok) {
    assert.equal(text.file.kind, "text");
    assert.equal(text.file.filename, "culvert.txt");
    assert.equal(text.file.extractionText, null);
  }

  const oversized = new Uint8Array(TUTOR_MAX_ORIGINAL_BYTES + 1);
  oversized.set(new TextEncoder().encode("%PDF-"), 0);
  const refused = await prepareTutorOriginal("chapter.pdf", oversized);
  assert.deepEqual(refused, { ok: false, code: "too_large" });
  assert.deepEqual(await prepareTutorOriginal("chapter.docx", new Uint8Array([1, 2, 3])), { ok: false, code: "invalid" });
});
