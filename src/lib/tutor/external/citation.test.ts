import assert from "node:assert/strict";
import test from "node:test";

import {
  buildQuestionRelevantExcerpt,
  citationFromExcerpt,
  deriveOfficialPdfDocumentTitle,
  stripPdfExtractionMarkers,
} from "./citation.ts";
import { formatCitationPagesLabel } from "./citation-format.ts";

const QUESTION =
  "For Ghana WASSCE private candidates in the 2026 Second Series, what are the official rules about taking mobile phones into the examination hall?";

const MARKED_PDF = [
  "--- pdf-page 1 ---",
  "# PDF page 1",
  "THE WEST AFRICAN EXAMINATIONS COUNCIL ACCRA",
  "WEST AFRICAN SENIOR SCHOOL CERTIFICATE EXAMINATION FOR PRIVATE CANDIDATES, 2026 - SECOND SERIES MANUAL FOR REGISTRATION",
  "Please read these instructions carefully before you begin online registration.",
  "",
  "--- pdf-page 10 ---",
  "# PDF page 10",
  "Candidates offering Foods and Nutrition will be notified through their mobile phones using Short Message Service (SMS).",
  "",
  "--- pdf-page 17 ---",
  "# PDF page 17",
  "Check Appendix A for centre codes. Unrelated registration notes continue here.",
  "",
  "--- pdf-page 32 ---",
  "# PDF page 32",
  "SPECIAL WARNING ON MOBILE PHONES",
  "32. Under no circumstance should mobile phones be brought into the examination hall.",
  "Where a candidate is found with a mobile phone or any other electronic communication device in the examination hall, the entire results of the candidate shall be withheld pending the cancellation of his/her entire results by the appropriate Committee of Council.",
].join("\n");

test("stripPdfExtractionMarkers removes page banners and keeps rule wording", () => {
  const cleaned = stripPdfExtractionMarkers(MARKED_PDF);
  assert.equal(cleaned.includes("--- pdf-page"), false);
  assert.equal(cleaned.includes("# PDF page"), false);
  assert.match(cleaned, /SPECIAL WARNING ON MOBILE PHONES/i);
  assert.match(cleaned, /PRIVATE CANDIDATES, 2026 - SECOND SERIES/i);
});

test("page-aware excerpt uses the supporting page, not PDF page 1", () => {
  const built = buildQuestionRelevantExcerpt(MARKED_PDF, QUESTION, 700);
  assert.ok(built.pages.includes(32));
  assert.equal(built.pages.includes(1), false);
  assert.equal(built.primaryPage, 32);
  assert.match(built.documentTitle, /PRIVATE CANDIDATES, 2026 - SECOND SERIES/i);
  assert.match(built.scopeLabel ?? "", /PRIVATE CANDIDATES, 2026 - SECOND SERIES/i);
  assert.match(built.preview, /SPECIAL WARNING ON MOBILE PHONES|Under no circumstance should mobile phones/i);
  assert.equal(built.preview.includes("--- pdf-page"), false);
  assert.equal(built.preview.includes("Please read these instructions"), false);
  assert.equal(built.preview.includes("Check Appendix A"), false);
  assert.match(built.evidenceText, /WASSCE|PRIVATE CANDIDATES, 2026/i);
  assert.match(built.evidenceText, /examination hall/i);

  const citation = citationFromExcerpt({
    url: "https://waecgh.org/wp-content/uploads/2026/08/UPDATED-2026-PC-2-REG.-MANUAL.pdf",
    host: "waecgh.org",
    publishedAt: null,
    retrievedAt: "2026-11-04T12:00:00.000Z",
    built,
  });
  assert.match(citation.title, /PRIVATE CANDIDATES, 2026/i);
  assert.equal(citation.title.includes("PDF page"), false);
  assert.ok(citation.url.endsWith("#page=32"));
  assert.deepEqual(citation.pages, [32]);
  assert.equal(formatCitationPagesLabel(citation.pages), "Page 32");
});

test("document title prefers the sitting manual heading over page labels", () => {
  assert.match(deriveOfficialPdfDocumentTitle(MARKED_PDF), /MANUAL FOR REGISTRATION|PRIVATE CANDIDATES, 2026/i);
  assert.equal(deriveOfficialPdfDocumentTitle("--- pdf-page 1 ---\n# PDF page 1\nHello"), "Hello");
});

test("noncontiguous supporting pages stay separated in passages", () => {
  const content = [
    "--- pdf-page 1 ---",
    "# PDF page 1",
    "WEST AFRICAN SENIOR SCHOOL CERTIFICATE EXAMINATION FOR PRIVATE CANDIDATES, 2026 - SECOND SERIES MANUAL FOR REGISTRATION",
    "",
    "--- pdf-page 12 ---",
    "# PDF page 12",
    "12. Candidates must not bring any books, paper, or any other unauthorized materials into the examination hall.",
    "Mobile phones are also barred under this section: candidates must not bring a mobile phone into the examination hall.",
    "",
    "--- pdf-page 32 ---",
    "# PDF page 32",
    "SPECIAL WARNING ON MOBILE PHONES Under no circumstance should mobile phones be brought into the examination hall. Where a candidate is found with a mobile phone or any other electronic communication device in the examination hall, the entire results shall be withheld.",
  ].join("\n");
  const built = buildQuestionRelevantExcerpt(content, QUESTION, 700);
  assert.deepEqual(built.pages, [12, 32]);
  assert.equal(built.primaryPage, 32);
  assert.equal(built.passages.length, 2);
  assert.equal(built.passages[0]?.page, 12);
  assert.equal(built.passages[1]?.page, 32);
  assert.ok(built.passages.every((passage) => !passage.text.includes("--- pdf-page")));
  assert.equal(formatCitationPagesLabel(built.pages), "Pages 12 and 32");
  const citation = citationFromExcerpt({
    url: "https://waecgh.org/wp-content/uploads/2026/08/UPDATED-2026-PC-2-REG.-MANUAL.pdf",
    host: "waecgh.org",
    publishedAt: null,
    retrievedAt: "2026-11-04T12:00:00.000Z",
    built,
  });
  assert.ok(citation.url.endsWith("#page=32"), "link uses the highest-scoring supporting page");
});
