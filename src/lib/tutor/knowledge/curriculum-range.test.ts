import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  curriculumExtractionBatches,
  curriculumExtractionComplete,
  curriculumExtractionGaps,
  curriculumRangeChoice,
  curriculumRangeProblem,
  curriculumScopeProblem,
  tutorSectionOutsideBatch,
} from "./curriculum-range.ts";
import { extractTutorPdf } from "./pdf-extract.ts";
import { renderTutorPdfPage } from "./pdf-page.ts";

const mathPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../../local-documents/curriculum/Mathematics-Curriculum.pdf");

test("document coverage and wide-scope batches skip extracted pages", () => {
  const ranges = [
    { start: 1, end: 40, sourceId: null },
    { start: 41, end: 67, sourceId: null },
  ];
  assert.equal(curriculumExtractionComplete(67, ranges), true);
  assert.deepEqual(curriculumExtractionGaps(67, ranges), []);
  assert.deepEqual(curriculumExtractionBatches(67, ranges), []);
  assert.equal(curriculumScopeProblem(67, 1, 67), null);
  assert.equal(curriculumExtractionComplete(67, [{ start: 1, end: 40, sourceId: null }]), false);
  assert.deepEqual(curriculumExtractionGaps(67, [{ start: 1, end: 40, sourceId: null }]), [{ start: 41, end: 67 }]);
  assert.deepEqual(
    curriculumExtractionBatches(300, [{ start: 1, end: 40, sourceId: null }], { start: 1, end: 300 }),
    [
      { start: 41, end: 80 },
      { start: 81, end: 120 },
      { start: 121, end: 160 },
      { start: 161, end: 200 },
      { start: 201, end: 240 },
      { start: 241, end: 280 },
      { start: 281, end: 300 },
    ],
  );
  assert.deepEqual(
    curriculumExtractionBatches(78, [], null),
    [
      { start: 1, end: 40 },
      { start: 41, end: 78 },
    ],
  );
});

test("the next curriculum range follows the open pages and stays within 40", () => {
  const first = [{ start: 301, end: 340, sourceId: null }];
  assert.deepEqual(curriculumRangeChoice(385, first, 340), { start: 341, end: 380 });
  const second = [...first, { start: 341, end: 380, sourceId: null }];
  assert.deepEqual(curriculumRangeChoice(385, second, 380), { start: 381, end: 385 });
  assert.deepEqual(curriculumRangeChoice(385, [...second, { start: 381, end: 385, sourceId: null }], 385), { start: 1, end: 40 });
  assert.equal(curriculumRangeChoice(385, Array.from({ length: 10 }, (_, index) => ({ start: index * 40 + 1, end: index === 9 ? 385 : (index + 1) * 40, sourceId: null })), 385), null);
  assert.equal(curriculumRangeProblem(385, first, 301, 340), "duplicate");
  assert.equal(curriculumRangeProblem(385, first, 330, 350), "duplicate");
  assert.equal(curriculumRangeProblem(385, second, 381, 385), null);
  assert.equal(curriculumRangeProblem(385, second, 341, 381), "range");
  assert.equal(curriculumRangeProblem(385, second, 381, 386), "invalid");
  assert.equal(tutorSectionOutsideBatch({ start: 301, end: 340 }, { pageStart: 341, pageEnd: 380 }), true);
  assert.equal(tutorSectionOutsideBatch({ start: 341, end: 380 }, { pageStart: 341, pageEnd: 380 }), false);
  assert.equal(tutorSectionOutsideBatch(null, { pageStart: 9, pageEnd: 9 }), false);
});

test("Mathematics pages 341-380 and 381-385 extract as separate batches", { skip: fs.existsSync(mathPath) ? false : "local Mathematics PDF is not in this checkout" }, async () => {
  const bytes = new Uint8Array(fs.readFileSync(mathPath));
  const middle = await extractTutorPdf(bytes, { pageStart: 341, pageEnd: 380 });
  const finalBatch = await extractTutorPdf(bytes, { pageStart: 381, pageEnd: 385 });
  const tooFar = await extractTutorPdf(bytes, { pageStart: 381, pageEnd: 386 });
  assert.equal(middle.ok, true);
  assert.equal(finalBatch.ok, true);
  assert.equal(tooFar.ok, false);
  if (!middle.ok || !finalBatch.ok || tooFar.ok) return;
  assert.equal(middle.sections[0]?.pageStart, 341);
  assert.equal(middle.sections.at(-1)?.pageStart, 380);
  assert.equal(middle.sections.length <= 40, true);
  assert.equal((middle.sections[0]?.bodyText.length ?? 0) > 40, true);
  assert.equal(middle.text.includes("--- pdf-page 301 ---"), false);
  assert.equal(finalBatch.sections[0]?.pageStart, 381);
  assert.equal(finalBatch.sections.at(-1)?.pageStart, 385);
  assert.equal((finalBatch.sections.at(-1)?.bodyText.length ?? 0) > 20, true);
  assert.equal(tooFar.code, "range");
  const dir = path.join(path.dirname(mathPath), "..", "math-pages");
  fs.mkdirSync(dir, { recursive: true });
  for (const page of [341, 380, 385]) {
    const png = await renderTutorPdfPage(bytes, page);
    assert.equal(png?.subarray(0, 4).toString("hex"), "89504e47");
    if (png) fs.writeFileSync(path.join(dir, `continuation-${page}.png`), png);
  }
  fs.writeFileSync(path.join(dir, "continuation-extract.json"), JSON.stringify({
    page341: middle.sections[0],
    page380: middle.sections.at(-1),
    page381: finalBatch.sections[0],
    page385: finalBatch.sections.at(-1),
    middleSections: middle.sections.length,
    finalSections: finalBatch.sections.length,
  }, null, 2));
});
