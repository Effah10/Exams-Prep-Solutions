# Importing client question documents (planned workflow)

**Status:** not built. There is no client sample in the repository, so no importer has been written
and no format has been guessed. Before any work starts, the client should send **one real Word
document** (`.docx`) exactly as their authors produce it, ideally containing:

- objective questions with options and the marked answer;
- at least one theory question with a model answer or marking points;
- any maths notation, tables or images they normally use;
- whatever they use for subject, topic, year and source (headings, a cover table, file name…).

Until then, questions are entered manually with *Add multiple questions* or *Add another after
saving*. Both use the same validation and permissions as the single editor.

## Intended flow

1. **Upload.** An admin with `content.edit` uploads one `.docx` in Admin → Questions → Import.
   The file is processed server-side, never shared publicly, and deleted after the review is saved
   or abandoned.
2. **Extract.** The document is split into candidate questions. For each one we keep the question
   text, options, marked answer, explanation or model answer, and any year or source found nearby.
   Formatting is converted to the editor's supported content (paragraphs, lists, `\( \)` maths,
   tables). Anything that can't be converted faithfully is kept as plain text and flagged, never
   dropped.
3. **Review.** The candidates open in the existing *Add multiple questions* workspace, one numbered
   entry per question, with the same per-entry checks and student preview. The author edits or
   removes entries before anything is saved.
4. **Assign topics.** Subject and topic are chosen once as shared details. They may be pre-filled
   when the document states them clearly, and the author can split entries across topics before
   saving. Topics are never created automatically.
5. **Save as drafts.** The first save always creates drafts. Publishing stays an explicit step for
   admins with `content.publish`, using the same "publish selected entries that pass every check"
   rule. Saves are retry-safe, so a repeated import does not duplicate questions. Each saved question
   is audit-logged as a normal create.

## What gets flagged (never guessed)

- No marked answer, or more than one marked answer.
- Fewer than two options, repeated options, or option labels out of sequence.
- Text that might belong to the previous or next question (for example, a shared passage).
- Maths, symbols, tables or images that could not be converted.
- Year or source that is missing or inconsistent with the rest of the document.
- A question that closely matches one already in the bank.

Flagged entries show their reason in the entry list and can only be saved as drafts until the author
resolves them.

## Out of scope for the first version

Scanned PDFs or images (OCR), automatic topic creation, publishing without review, and bulk imports
of several documents at once.
