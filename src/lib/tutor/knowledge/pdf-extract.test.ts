import assert from "node:assert/strict";
import test from "node:test";

import { buildTextPdf } from "./pdf-fixture.ts";
import { assemblePdfPage, classifyTutorPdfProblem, extractTutorPdf, finishWithin, inspectTutorPdf, parseTutorPdfExtraction, sectionsFromPdfPages } from "./pdf-extract.ts";
import { TUTOR_MAX_CURRICULUM_PAGES, TUTOR_MAX_PDF_TEXT_ITEMS, TUTOR_MAX_SECTION_CHARS } from "./limits.ts";

test("missing worker or fonts are configuration, not unsupported documents", () => {
  assert.equal(
    classifyTutorPdfProblem(Object.assign(new Error('Setting up fake worker failed: "Cannot find module \'.../pdf.worker.mjs\'".'), { name: "Error" })),
    "configuration",
  );
  assert.equal(
    classifyTutorPdfProblem(Object.assign(new Error("pdfjs-dist legacy worker is not available"), { name: "TutorPdfConfigurationError" })),
    "configuration",
  );
  assert.equal(
    classifyTutorPdfProblem(Object.assign(new Error("Cannot find module '.../pdf.worker.mjs' imported from pdf.mjs"), { code: "ERR_MODULE_NOT_FOUND" })),
    "configuration",
  );
  assert.equal(classifyTutorPdfProblem(Object.assign(new Error("Unexpected PDF operator"), { name: "UnknownErrorException" })), "unsupported");
});

test("a multi-page PDF keeps each file page and accented text", async () => {
  const bytes = buildTextPdf([
    [{ text: "Leaves caf\u00e9", x: 72, y: 720 }],
    [{ text: "Roots hold the soil", x: 72, y: 700 }],
  ]);
  const extracted = await extractTutorPdf(bytes);
  assert.equal(extracted.ok, true);
  if (!extracted.ok) return;
  assert.equal(extracted.sections.length, 2);
  assert.equal(extracted.sections[0].pageStart, 1);
  assert.equal(extracted.sections[0].pageEnd, 1);
  assert.equal(extracted.sections[0].bodyText, "Leaves caf\u00e9");
  assert.equal(extracted.sections[1].pageStart, 2);
  assert.equal(extracted.sections[1].bodyText, "Roots hold the soil");
  assert.deepEqual(parseTutorPdfExtraction(extracted.text).sections, extracted.sections);
  assert.equal(extracted.notes.includes("layout"), false);
});

test("columns and tables are extracted and flagged for review", async () => {
  const flagged = assemblePdfPage([
    { text: "Left column", x: 72, y: 700 },
    { text: "Right column", x: 320, y: 700 },
    { text: "A", x: 72, y: 640 },
    { text: "B", x: 180, y: 640 },
    { text: "C", x: 288, y: 640 },
    { text: "D", x: 72, y: 620 },
    { text: "E", x: 180, y: 620 },
    { text: "F", x: 288, y: 620 },
    { text: "G", x: 72, y: 600 },
    { text: "H", x: 180, y: 600 },
    { text: "I", x: 288, y: 600 },
  ]);
  assert.equal(flagged.layout, true);
  assert.equal(flagged.text.includes("Left column"), true);
  assert.equal(flagged.text.includes("Right column"), true);
  const bytes = buildTextPdf([[
    { text: "Left column", x: 72, y: 700 },
    { text: "Right column", x: 320, y: 700 },
  ]]);
  const extracted = await extractTutorPdf(bytes);
  assert.equal(extracted.ok, true);
  if (!extracted.ok) return;
  assert.equal(extracted.notes.includes("layout"), true);
  assert.equal(extracted.sections[0].bodyText.includes("Left column"), true);
  assert.equal(extracted.sections[0].bodyText.includes("Right column"), true);
});

test("an empty page is named and a fully empty PDF is refused", async () => {
  const mixed = await extractTutorPdf(buildTextPdf([
    [{ text: "Only the first page has text", x: 72, y: 720 }],
    [],
  ]));
  assert.equal(mixed.ok, true);
  if (!mixed.ok) return;
  assert.equal(mixed.sections.length, 1);
  assert.deepEqual(mixed.notes, ["empty:2"]);
  const scanned = await extractTutorPdf(buildTextPdf([[]]));
  assert.deepEqual(scanned, { ok: false, code: "scanned" });
});

test("encrypted, malformed, oversized and unreadably long PDFs are refused whole", async () => {
  const encrypted = await extractTutorPdf(buildTextPdf([[{ text: "Hidden", x: 72, y: 720 }]], { encrypt: true }));
  assert.deepEqual(encrypted, { ok: false, code: "encrypted" });
  const malformed = await extractTutorPdf(Buffer.from("%PDF-1.4\n%%EOF\n"));
  assert.equal(malformed.ok, false);
  if (malformed.ok) return;
  assert.equal(malformed.code === "malformed" || malformed.code === "unsupported", true);
  const notPdf = await extractTutorPdf(Buffer.from("hello"));
  assert.deepEqual(notPdf, { ok: false, code: "malformed" });
  const tooMany = await extractTutorPdf(buildTextPdf(Array.from({ length: 41 }, (_, index) => [{ text: `Page ${index + 1}`, x: 72, y: 720 }])));
  assert.deepEqual(tooMany, { ok: false, code: "too_many_pages" });
  const tooLong = sectionsFromPdfPages([{ page: 1, text: "a".repeat(TUTOR_MAX_SECTION_CHARS * 40 + 1), layout: false }]);
  assert.deepEqual(tooLong, { ok: false, code: "too_long" });
  const timed = await extractTutorPdf(buildTextPdf([[{ text: "Slow", x: 72, y: 720 }]]), { deadlineMs: 0 });
  assert.deepEqual(timed, { ok: false, code: "timeout" });
});

test("a selected page range keeps the PDF page positions", async () => {
  const pages = Array.from({ length: 60 }, (_, index) => [{ text: `Curriculum page ${index + 1}`, x: 72, y: 720 }]);
  const bytes = buildTextPdf(pages);
  const whole = await extractTutorPdf(bytes);
  assert.deepEqual(whole, { ok: false, code: "too_many_pages" });
  const range = await extractTutorPdf(bytes, { pageStart: 41, pageEnd: 60 });
  assert.equal(range.ok, true);
  if (!range.ok) return;
  assert.equal(range.sections[0].pageStart, 41);
  assert.equal(range.sections[0].bodyText, "Curriculum page 41");
  assert.equal(range.sections.at(-1)?.pageStart, 60);
  assert.equal(range.text.includes("--- pdf-page 41 ---"), true);
  assert.equal(range.text.includes("--- pdf-page 1 ---"), false);
  const tooWide = await extractTutorPdf(bytes, { pageStart: 1, pageEnd: 41 });
  assert.deepEqual(tooWide, { ok: false, code: "range" });
  const inspected = await inspectTutorPdf(bytes, { maxPages: TUTOR_MAX_CURRICULUM_PAGES });
  assert.deepEqual(inspected, { ok: true, pageCount: 60 });
  const over = await inspectTutorPdf(bytes, { maxPages: 40 });
  assert.deepEqual(over, { ok: false, code: "too_many_pages" });
});

test("a curriculum file may reach page 385 and is refused above 400 pages", async () => {
  const accepted = buildTextPdf(Array.from({ length: 385 }, (_, index) => [{ text: `Stored page ${index + 1}`, x: 72, y: 720 }]));
  const inspected = await inspectTutorPdf(accepted);
  assert.deepEqual(inspected, { ok: true, pageCount: 385 });
  const range = await extractTutorPdf(accepted, { pageStart: 346, pageEnd: 385 });
  assert.equal(range.ok, true);
  if (!range.ok) return;
  assert.equal(range.sections.length, 40);
  assert.equal(range.sections[0].pageStart, 346);
  assert.equal(range.sections[0].bodyText, "Stored page 346");
  assert.equal(range.sections.at(-1)?.pageStart, 385);
  assert.equal(range.sections.at(-1)?.bodyText, "Stored page 385");
  assert.equal(range.text.includes("--- pdf-page 385 ---"), true);
  const whole = await extractTutorPdf(accepted);
  assert.deepEqual(whole, { ok: false, code: "too_many_pages" });
  const refused = await inspectTutorPdf(buildTextPdf(Array.from({ length: 401 }, (_, index) => [{ text: `Page ${index + 1}`, x: 72, y: 720 }])));
  assert.deepEqual(refused, { ok: false, code: "too_many_pages" });
  const boundary = await inspectTutorPdf(buildTextPdf(Array.from({ length: 400 }, () => [{ text: "Boundary", x: 72, y: 720 }])));
  assert.deepEqual(boundary, { ok: true, pageCount: 400 });
});

test("extraction aborts when the deadline passes and stops after the text-item bound", async () => {
  let aborted = false;
  const started = Date.now();
  const hung = await finishWithin(30, (signal) => new Promise((_, reject) => {
    signal.addEventListener("abort", () => {
      aborted = true;
      reject(Object.assign(new Error("stopped"), { name: "AbortError" }));
    }, { once: true });
  }));
  assert.deepEqual(hung, { ok: false, code: "timeout" });
  assert.equal(aborted, true);
  assert.equal(Date.now() - started < 1000, true);

  const bytes = buildTextPdf([
    [{ text: "First", x: 72, y: 720 }],
    [{ text: "Second", x: 72, y: 720 }],
  ]);
  let pagesRead = 0;
  const cancelStarted = Date.now();
  const cancelled = await extractTutorPdf(bytes, {
    deadlineMs: 3000,
    readPage: (_page, signal) => new Promise((resolve, reject) => {
      pagesRead += 1;
      const timer = setTimeout(() => resolve([{ str: "late", transform: [1, 0, 0, 1, 72, 720] }]), 5_000);
      signal.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(Object.assign(new Error("stopped"), { name: "AbortError" }));
      }, { once: true });
    }),
  });
  assert.deepEqual(cancelled, { ok: false, code: "timeout" });
  assert.equal(pagesRead, 1);
  assert.equal(Date.now() - cancelStarted < 5000, true);

  let flooded = 0;
  const tooManyItems = await extractTutorPdf(bytes, {
    readPage: async () => {
      flooded += 1;
      return Array.from({ length: TUTOR_MAX_PDF_TEXT_ITEMS + 1 }, () => ({ str: "a", transform: [1, 0, 0, 1, 10, 10] }));
    },
  });
  assert.deepEqual(tooManyItems, { ok: false, code: "too_long" });
  assert.equal(flooded, 1);
});
