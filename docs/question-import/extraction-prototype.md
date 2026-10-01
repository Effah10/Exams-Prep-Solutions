# DOCX extraction prototype

**Status:** local prototype only.
- It is not wired into the app, database or storage, and there is no route, action or migration.
- It turns a `.docx` question paper into structured, reviewable items and never saves anything.

## Run it

```powershell
node --experimental-strip-types scripts/local-docx-extract/run.ts "C:\path\to\paper.docx"
npm test   # includes src/lib/import/docx/docx-extract.test.ts (synthetic documents only)
```

The script writes `out/<name>.json` (full result) and `out/<name>.md` (readable report) under `scripts/local-docx-extract/`. That folder's `.gitignore` excludes `out/` and `*.docx`, so client files and extracted client text are never committed.

## Code

| File | Role |
| --- | --- |
| `src/lib/import/docx/zip.ts` | Minimal ZIP reader (stored and deflate) with safety limits. |
| `src/lib/import/docx/xml.ts` | Small XML parser. Rejects any `DOCTYPE`, so external-entity attacks are impossible. |
| `src/lib/import/docx/wordml.ts` | Reads paragraphs and runs: effective bold, italic, underline, highlight and colour through style inheritance; Word list numbering with computed labels; tables; unsupported content. |
| `src/lib/import/docx/extract.ts` | Splits paragraphs into questions and runs the checks. Pure function over the blocks. |
| `src/lib/import/docx/index.ts` | `extractDocx(bytes)`: file checks, then `{status:"ok", result}` or `{status:"rejected", code}`. |

**No new dependencies.** It uses only `node:zlib` plus small, bounded parsers. Adopting a maintained library such as `fflate` for unzipping is an option for production. The extraction logic would not change.

## How questions are found (no hard-coded IDs or counts)

1. **Word list paragraphs are classified by list format and level:**
   - decimal at level 0 is a question;
   - upper- or lower-letter is an option;
   - Roman numerals (or decimal at a deeper level) are a statement.

   Labels are computed from the numbering definitions: start values, overrides, and restarts per definition. List and definition IDs are never assumed.
2. **Typed numbering is a fallback,** for lines such as `1.`, `Q2)`, `(a)`, `B.` and `(iii)`. It is flagged `manual_numbering`, so the reviewer knows the structure was inferred from text.
3. **Template lines are recognised when present:**
   - `Answer:` / `Correct answer:`;
   - `Explanation:`;
   - `Topic:`;
   - `Difficulty:`.
4. **Everything else is kept in place:**
   - text before the first option belongs to the question stem;
   - text after the options is the explanation;
   - blank paragraphs are separators;
   - content before Question 1 is the paper preamble, used only for suggestions.

   The number of paragraphs per question is never assumed.

## Output per question

- `sourceNumber` and `sourceLabel`: the original number, for example 28.
- `sequence`: order in the document.
- `numbering`: `word_list` or `typed`.
- `stem`, `statements` (label, text and paragraph), and `questionText`: the stem followed by the "I. …" statement lines, kept inside the question.
- `options`: ordered, each with label, text, paragraph and formatting `evidence`.
- `answer`:
  - `status`: candidate, missing, multiple or conflict;
  - `label`;
  - `basis`: formatting or explicit;
  - `evidence` in plain words.
- `explanation` (or null) and template `metadata` (topic and difficulty as written).
- `paragraphs.question` and `paragraphs.all`: 1-based paragraph references for the source-context panel.
- `unsupported`: tables, images, equations, objects, symbols, fields, footnotes, comments and tracked changes, each with its paragraph.
- `warnings`: each with code, severity, message, paragraphs and related question.
- `reviewStatus`:
  - `blocked`: missing question text, fewer than 2 options, or unsupported content;
  - `needs_attention`: any warning or error;
  - `needs_confirmation`: clean, but a person must still confirm it.

The result also contains `preamble`, `paperSuggestions` (each field is `detected` with its paragraph, or `missing`), `documentWarnings` and a `summary`.

**Formatting.** Partial emphasis is converted to the editor's `**bold**` and `*italic*` syntax, and literal asterisks are escaped. Formatting that covers a whole paragraph is treated as styling or answer marking and is not copied into the text. Wording, spacing and punctuation are otherwise unchanged.

## Answer candidates, never answers

- An explicit `Answer:` line wins. If it disagrees with the bold option, the result is `answer_conflict`.
- Otherwise, the **single fully bold option** becomes the candidate.
- No bold option gives `missing_answer_candidate`, and several give `multiple_answer_candidates`. Both are errors.
- Partial bold, highlight, underline and colour are shown only as `weak_answer_signal`. They are never used to choose an answer.
- The candidate is labelled as pending until someone confirms the client's convention. The prototype never infers answers from the explanation or from general knowledge.

## Checks and warnings

| Severity | Codes |
| --- | --- |
| error | `missing_question_text`, `too_few_options`, `missing_answer_candidate`, `multiple_answer_candidates`, `answer_conflict`, `explicit_answer_not_an_option`, `unsupported_content`, `numbering_duplicate` |
| warning | `unexpected_option_count`, `option_labels_irregular`, `statement_labels_irregular`, `statement_after_options`, `text_between_options`, `missing_explanation`, `explanation_mismatch_suspected`, `explanation_possibly_displaced`, `numbering_gap`, `orphan_content`, `weak_answer_signal` |
| info | `manual_numbering`, `explanation_repeats_question`, `explanation_low_overlap`, `explanation_style_differs`, `explanation_reused` |

**How the explanation checks work:**
- They use content-word overlap: lowercase words, stop words removed, compared by prefix.
- A **mismatch** is raised only when the explanation shares nothing with its own question and answer but does match another question's answer.
- A question without an explanation that is the target of a mismatch gets `explanation_possibly_displaced`.
- Content is never moved.

## File safety (checked before parsing)

| Check | Rejection code |
| --- | --- |
| Larger than 10 MB | `file_too_large` |
| Not a ZIP, or no `word/document.xml` | `not_zip` / `not_docx` |
| Macros (`vbaProject.bin`) | `macro_document` |
| ZIP64, encrypted entries or unsafe paths | `zip64`, `encrypted`, `unsafe_path` |
| Damaged or truncated package | `corrupt` |
| Unsupported compression | `unsupported_compression` |
| Too many entries or oversized entries (zip bombs) | `too_many_entries`, `entry_too_large`, `too_large` |
| Any `DOCTYPE`, or excessive nesting | `malformed_xml` |
| Anything else unexpected | `unreadable` |

**ZIP limits:** 2,000 entries, 32 MB per entry and 128 MB uncompressed in total.

## Supported formats

**1. This client's structure (`numbered-objective-v1`).** Word-numbered questions and lettered options, an optional Roman or lettered statement list, bold answer marking, and the explanation after the options.

**2. Optional template (already recognised).** A simple layout the client can adopt for new material, with no retyping of existing documents:

```text
1. Question text (Word numbering or typed "1.")
A. Option
B. Option
C. Option
D. Option
Correct answer: B
Explanation: Why B is right.
Topic: Governance            (optional)
Difficulty: Standard         (optional)
```

The `Topic` and `Difficulty` values are kept as written, as suggestions. At import they must match an existing topic or difficulty label, or be left unassigned. Topics are never created automatically.

## Deferred, and how each could be added later

| Deferred | Later approach |
| --- | --- |
| PDF | Add a text-layer reader producing the same `Block` list; typed-numbering rules already exist. Scanned PDFs need OCR (next row). |
| Scanned documents (OCR) | Self-hosted OCR, producing blocks marked `typed` with lower-confidence warnings. Every item is always reviewed. |
| Tables, images and equations inside questions | Currently flagged and blocked. Later: store images in the private import bucket, convert equations (OMML) to the editor's `\( \)` maths, and render tables. |
| Theory questions and marking schemes | New format profile (`numbered-theory-v1`) on the same reader. |
| AI answer inference or classification | Out of scope by decision. If added, results are suggestions shown as such and never override source evidence. |
| Advanced mock generation | Planned separately. It needs reviewed difficulty (see the architecture proposal). |
