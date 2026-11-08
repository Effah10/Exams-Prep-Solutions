import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { resolveTutorPdfStandardFonts, tutorPdfStandardFontDataUrl } from "./pdf-standard-fonts.ts";

test("standard fonts resolve from the installed pdfjs-dist package", () => {
  const resolved = resolveTutorPdfStandardFonts();
  assert.equal(resolved.ok, true);
  if (!resolved.ok) return;
  assert.equal(resolved.directory.endsWith(path.sep), true);
  assert.match(resolved.directory, /standard_fonts/);
  assert.equal(tutorPdfStandardFontDataUrl(), resolved.directory);
});

test("fonts still resolve when process.cwd is not the project root", () => {
  const root = process.cwd();
  const previous = root;
  try {
    process.chdir(path.join(root, "scripts"));
    const resolved = resolveTutorPdfStandardFonts();
    assert.equal(resolved.ok, true);
    if (!resolved.ok) return;
    assert.equal(resolved.source === "createRequire" || resolved.source === "module-relative", true);
    assert.equal(tutorPdfStandardFontDataUrl(), resolved.directory);
  } finally {
    process.chdir(previous);
  }
});
