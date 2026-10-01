# WASSCE 2022 sample: inspection report

**Document:** the client's `WASSCE 2022.docx` (WASSCE 2022, Social Studies, Paper 1, objective test). It was inspected locally on 2026-09-29.

**Where the material lives:**
- The source file is not in the repository.
- The verbatim extraction is written to `scripts/local-docx-extract/out/`, which is git-ignored.
- This report deliberately describes the sample by question and paragraph number rather than quoting it.

**How it was inspected:**
1. A raw structural dump of the WordprocessingML (document, styles and numbering parts).
2. The local extraction prototype (`src/lib/import/docx`).

No external service, AI tool or upload was used.

## Requested observations

| Observation | Result | Evidence |
| --- | --- | --- |
| 50 objective questions | **Confirmed** | 50 question paragraphs share one Word decimal list at level 0. The extractor returns sequence 1–50 with no gaps or duplicates. |
| Four options each | **Confirmed** | Each question's options are their own upper-letter Word list (A–D). All 50 questions have exactly 4 options. |
| Word automatic numbering | **Confirmed** | No typed question numbers or option letters. Numbers and letters come only from the numbering definitions. |
| One bold option per question | **Confirmed** | Every question has exactly one fully bold option. No option is partly bold, highlighted, underlined or coloured. |
| Question 28 uses Roman-numeral statements | **Confirmed** | Four statements in an upper-Roman Word list (I–IV), then an empty paragraph, then options A–D that refer to the statements. The statements stay inside the question. |
| Question 40 has no explanation | **Confirmed** | Its options are followed directly by Question 41. Question 40 spans 5 paragraphs where the others span 6. |
| The explanation under Question 41 is about arbitration, but the question is about allegiance | **Confirmed** | The explanation shares no key words with Question 41's stem or bold answer. It does match Question 40's bold option (arbitration). This fits a misplaced explanation, but it is **not moved**; both items are flagged for the client. |

The answer letters are spread A 16, B 9, C 12, D 13, so no letter dominates suspiciously.

## Other findings

- **Structure:**
  - **Heading:** three bold lines at the top, giving the examination and year, the subject and paper number, and "objective test".
  - **Missing from the document:** session or sitting, country, duration, instructions, and an answer-key section.
  - **Not detected:** topics and difficulty.
- **Paragraph pattern varies:**
  - Most questions are laid out as stem, four options, explanation and a blank separator.
  - There is **no separator** between Questions 12/13, 24/25 and 26/27.
  - Question 28 spans 10 paragraphs and Question 40 spans 5.
  - Any "every N paragraphs" rule would therefore fail.
- **Numbering definitions:**
  - Each option list uses its own definition. One question's option list is defined out of order relative to its neighbour's.
  - List IDs are not meaningful and must not be hard-coded; the prototype doesn't.
- **Emphasis in stems:** Questions 9, 10 and 12 have one bold word in the stem (for example "best"). This is emphasis, not answer marking, and is kept as `**word**`.
- **Explanation formatting:** 48 explanations are bold italic across the whole paragraph. Question 24's explanation is plain.
  - Flagged at `info` level only; it may be a formatting slip or a sign the text is not an explanation.
- **Reused explanations:** the same explanation text appears under Questions 2 and 30, 11 and 35, and 13 and 38.
  - Flagged at `info` level, because the client may reuse explanations deliberately.
- **Weak explanations:**
  - Question 37's explanation largely restates the question.
  - Question 28's explanation shares no key words with its statements or answer.
  - Both are `info` level: worth a glance, not a blocker.
- **Wording and spacing kept exactly:**
  - Stray spaces before full stops, inconsistent end punctuation on options, and capitalisation are preserved.
  - A few words look like typing slips, for example in Questions 10, 28 and 29. The prototype does not spell-check or correct them.
  - They are listed here only as items for the client to confirm.
- **Unsupported content:** none. There are no tables, images, text boxes, equations, embedded objects, fields, footnotes, comments or tracked changes.
  - The document only contains proofing marks, bookmarks and page-break hints, and these are ignored.

## Validation of the prototype on this sample

Run: `node --experimental-strip-types scripts/local-docx-extract/run.ts "<path>\WASSCE 2022.docx"`

- **Counts:**
  - 357 body paragraphs.
  - 50 questions, 200 options and 50 answer candidates.
  - 1 missing explanation.
  - 0 unsupported items and 0 document-level warnings.
- **Review status:**
  - 48 questions are `needs_confirmation`: clean, but a person must still confirm the answer.
  - 2 are `needs_attention` (Questions 40 and 41).
  - 0 are `blocked`.
- **Question 40:**
  - `missing_explanation` (warning).
  - `explanation_possibly_displaced` (warning), pointing to Question 41.
- **Question 41:** `explanation_mismatch_suspected` (warning), pointing to Question 40.
- **Info notes:**
  - `explanation_reused` on Questions 2/30, 11/35 and 13/38.
  - `explanation_repeats_question` on Question 37.
  - `explanation_low_overlap` on Question 28.
  - `explanation_style_differs` on Question 24.
- **Paper suggestions:**
  - Detected (each with its paragraph reference):
    - examination WASSCE;
    - year 2022;
    - subject "SOCIAL STUDIES";
    - paper number 1;
    - paper type "OBJECTIVE TEST".
  - Missing, and needing confirmation: session, country, duration and instructions.

## Questions for the client

**Answered (2026-09-29), see `architecture-proposal.md` section 10:**
- Bold marks the correct answer.
- Question 40 is Arbitration and Question 41 is Allegiance, each with an approved explanation. They are applied as review corrections; this report and the source stay as found.
- The session stays unspecified.
- The country is Ghana.
- The duration is 60 minutes, for timed Past Paper mode only.
- The instruction is "Answer all 50 questions."

**Still open:**
1. Are the reused explanations (Questions 2/30, 11/35, 13/38) intentional?
2. Can they confirm the suspected typing slips in Questions 10, 28 and 29, or supply corrected wording? We will not change the wording without confirmation.
