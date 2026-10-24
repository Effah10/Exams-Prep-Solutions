import assert from "node:assert/strict";
import test from "node:test";

import { buildTextPdf } from "./pdf-fixture.ts";
import { renderTutorPdfPage, tutorPdfPageDecision } from "./pdf-page.ts";

test("a page outside the stored range is not rendered", () => {
  const range = { kind: "object" as const, rangeStart: 301, rangeEnd: 340, pageCount: 385 };
  assert.equal(tutorPdfPageDecision(range, 335), "ok");
  assert.equal(tutorPdfPageDecision(range, 340), "ok");
  assert.equal(tutorPdfPageDecision(range, 300), "outside");
  assert.equal(tutorPdfPageDecision(range, 341), "outside");
  assert.equal(tutorPdfPageDecision(range, 401), "outside");
  assert.equal(tutorPdfPageDecision({ kind: "none", rangeStart: null, rangeEnd: null, pageCount: null }, 1), "missing");
  assert.equal(tutorPdfPageDecision({ kind: "bytes", rangeStart: null, rangeEnd: null, pageCount: null }, 2), "ok");
});

test("one requested page renders as a PNG and a missing page does not", async () => {
  const bytes = buildTextPdf([
    [{ text: "First file page", x: 72, y: 720 }],
    [{ text: "Second file page", x: 72, y: 720 }],
  ]);
  const first = await renderTutorPdfPage(bytes, 1);
  const second = await renderTutorPdfPage(bytes, 2);
  assert.ok(first);
  assert.ok(second);
  assert.equal(second.subarray(0, 4).toString("hex"), "89504e47");
  assert.notEqual(Buffer.from(first).toString("hex"), Buffer.from(second).toString("hex"));
  assert.equal(await renderTutorPdfPage(bytes, 3), null);
});
