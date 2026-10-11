# Question architecture and import: proposal

**Status:** proposal for review. The Question Bank changes in section 3.1 are implemented locally in
migration 020 (`20260929120000_020_optional_topics_difficulty_publication.sql`, not applied to the live
project; see `docs/020-optional-topics-runbook.md`). The rest is still a proposal.
- Every schema change below is for a **new** numbered migration.
- Existing migrations, 018 and 019 included, are not edited or rerun.
- **References:**
  - Line references come from the read-only inventory of the current code on 2026-09-29.
  - Sample findings are in `wassce-2022-sample-inspection.md`.
  - The extractor is described in `extraction-prototype.md`.

## 1. Direction

- **Source structure:** Subject → Exam paper → Questions.
- **One master Question Bank:**
  - A question exists once. Papers reference it and record its original number and order.
  - A question may belong to no paper (today's manual questions) or, rarely, to several papers.
- **Topics are optional classification,** not a structural requirement.
- **Student modes, now and later:**
  - Topic and quick practice (today, preserved);
  - Past papers (later);
  - Mock exams (later).

  None of the later modes is built in this phase.

## 2. Current state that matters

- **`questions.topic_id` is `NOT NULL`.** Beyond the column itself:
  - A trigger (`enforce_question_topic_subject`) raises an error for a missing or cross-subject topic.
  - `admin_save_question_core` rejects a missing topic.
  - Every student count and practice function **inner-joins active topics**.
- **Difficulty:**
  - `questions.difficulty` is `NOT NULL DEFAULT 'medium'`, and the save function turns an empty value into `medium`.
  - So "Standard" and "never classified" can't be told apart today.
  - No student feature reads difficulty.
- **Missing structures:**
  - There is no publication timestamp; publishing changes only `status` and `updated_at`.
  - There is no paper, exam body, session or country-on-content structure. `questions.year` and `questions.source` are free text.
- **Existing `exams` and `exam_questions` tables:**
  - They exist but are unused by the app and are super-admin only.
  - They describe a *deliverable test configuration* (mode, duration, attempts, window), not a *source paper*.
- **Attempts are frozen snapshots:**
  - `question_snapshot` holds question ID, version, text, topic ID and name, and options.
  - `answer_key_snapshot` holds the correct option ID and label, and the explanation.
  - `selection_snapshot` holds the chosen option.
  - Marking never reads live questions. Migration 019 only uses the live row to flag `contentChanged`.
- **Answer secrecy:**
  - Students have no `SELECT` on `questions` or `question_options`.
  - Answer keys become readable only after checking or submission, through the frozen key.

## 3. Proposed schema (one new migration, later)

### 3.1 Question Bank changes (additive)

| Change | Detail |
| --- | --- |
| `topic_id` becomes optional | `alter column topic_id drop not null`. Replace `enforce_question_topic_subject()` so it checks only when `topic_id is not null`. Replace `admin_save_question_core` so an absent `topic_id` is allowed, and a present one must still belong to the subject. The FK stays `on delete restrict`. |
| Difficulty can be Unclassified | `alter column difficulty drop not null, drop default`. NULL means **Unclassified**. The save function stops turning empty into `medium` and keeps the current value when the field is omitted. **No existing row is changed.** |
| Difficulty review marker | `difficulty_reviewed_at timestamptz null` and `difficulty_reviewed_by uuid null`, written only by the trigger. A difficulty counts as reviewed when an admin with `content.edit` sets it, changes it, or explicitly confirms an unchanged value. Mocks will require it. |
| Publication timestamps (as built in 020) | `first_published_at` (set once, the first time a question with known history is published), `last_published_at` (set on every transition into `published`, kept on unpublish or archive), and `publication_history_known` (false for every question that existed before 020, so its first publication stays unknown for good). Maintained by the `BEFORE INSERT OR UPDATE` trigger `questions_guard_review_and_publication`, so every write path is covered, including the save RPC and the plain status update. Edits to a published question change neither date. Callers cannot supply them. Does **not** change `version`. |
| Legacy `year` and `source` | Kept. When a question is saved from a confirmed paper, `year` is filled from the paper for existing bank filters. The paper membership is the authoritative source. |

**Backfill:** none (decided 2026-09-29).
- Existing questions keep both dates NULL with `publication_history_known = false`, so the admin UI shows "Not recorded". A later republication sets only `last_published_at`.
- Nothing is backfilled from `created_at` or `admin_audit_logs`.
- The dashboard recommendation is unchanged for now. If it later sorts by publication date, undated rows go after dated content.

### 3.2 `exam_papers` (the source paper)

| Column | Notes |
| --- | --- |
| `id` uuid PK | |
| `subject_id` uuid NOT NULL → `subjects` (restrict) | |
| `exam_body` text NOT NULL | For example `WAEC`, with a code format CHECK. A lookup table can come later if the list grows. |
| `examination` text NOT NULL | For example `WASSCE` or `BECE`. |
| `year` smallint NOT NULL | Between 1990 and 2100, the same range as questions. |
| `session` text NULL | Optional. Values: `may_june`, `nov_dec`. **NULL means not specified.** It is never inferred from the document or the year. The WASSCE 2022 sample stays unspecified. |
| `country_code` text NULL | Source country, for example `GH` (the WASSCE 2022 sample) or `REGIONAL`. It describes origin only: it never restricts which students can see the paper. |
| `paper_number` text NOT NULL | For example `1` or `2`. |
| `paper_type` text NOT NULL | `objective`, `theory`, `mixed` or `practical`. |
| `title` text NOT NULL | Display title, generated but editable. |
| `duration_minutes` int NULL | Used only by the timed Past Paper mode of this paper (the sample: 60). It never applies to untimed practice, nor as a default for other papers. |
| `instructions` text NULL | Shown before a Past Paper attempt (the sample: "Answer all 50 questions."). |
| `expected_question_count` int NULL | For example 50. Checked against the reviewed contents before the paper is published as complete. |
| `status` `question_status` NOT NULL default `draft` | Reuses the existing `draft` / `published` / `archived` enum. |
| `first_published_at`, `last_published_at`, `publication_history_known` | Same trigger pattern as questions (020). |
| `created_by`, `created_at`, `updated_at` | |

**Identity:** a unique index over `(subject_id, exam_body, examination, year, session, country_code, paper_number)`,
with NULL session treated as a value, applies once the other identity fields are known.
- An unspecified session still collides with another unspecified copy of the same identified paper.
- Multiple incomplete drafts are allowed while identity details are still missing; completing their details cannot create a duplicate.
- Paper type is descriptive, not part of identity, because Paper 1 is always the same paper.

**Publishing a paper requires all of these, enforced by a function rather than the UI:**
- subject, examination, year and paper number set (session stays optional);
- the details the selected exam mode needs, for example `duration_minutes` for timed Past Paper mode;
- `expected_question_count` set, and equal to the number of reviewed members;
- memberships numbered 1..N contiguously;
- every member question currently practice-eligible (published, at least 2 options, exactly one correct).

**Paper settings stay editable** (with the existing `AdminSelect` dropdowns). Changing them never
changes an attempt that has already started: each attempt stores the settings and question snapshots
it started with, as practice does today.

**Question publication is separate:**
- A question can be published and used in general practice while its paper is still a draft.
- Past Papers shows only published *and* currently complete papers, re-checked live. So unpublishing one member hides the paper again without a separate status change.

### 3.3 `exam_paper_questions` (membership)

| Column | Notes |
| --- | --- |
| `paper_id` → `exam_papers` (cascade), `question_id` → `questions` (restrict) | PK `(paper_id, question_id)` |
| `source_number` int NOT NULL | Original number, for example 28. `unique (paper_id, source_number)`. |
| `source_label` text NULL | As printed, if different. |
| `display_order` int NOT NULL | `unique (paper_id, display_order)`. Normally the same as `source_number`. |
| `section` text NULL, `marks` numeric NULL | For later theory and mixed papers. |

A trigger requires `question.subject_id = paper.subject_id`.

### 3.4 Import staging

**`import_batches`** (one uploaded file):

| Column | Notes |
| --- | --- |
| `id`, `created_by` | |
| `status` | `uploaded`, `extracted`, `failed`, `in_review`, `completed` or `abandoned` |
| `source_filename`, `source_bytes` | |
| `source_sha256` | Used to detect repeat uploads. |
| `storage_path` | Private bucket. |
| `extractor_version`, `format` | |
| `rejection_code` | |
| `paper_suggestions` jsonb | Detected fields plus paragraph references. |
| `exam_paper_id` NULL | Set once details are confirmed. |
| `summary` jsonb, timestamps | |
| `source_delete_after` | Retention (owner decision). |

A partial unique index on `(source_sha256)` over non-abandoned batches means a re-upload resumes the existing batch instead of creating a second one.

**`import_batch_items`** (one extracted question):

| Column | Notes |
| --- | --- |
| `batch_id` | |
| `sequence` | `unique (batch_id, sequence)` |
| `source_number` | |
| `extracted` jsonb | Immutable extractor output, including paragraphs and evidence. |
| `working` jsonb | Reviewer's edited copy: text, options, confirmed correct option, explanation, topic, difficulty. |
| `answer_candidate` jsonb | |
| `answer_confirmed_by`, `answer_confirmed_at` | |
| `warnings` jsonb | Plus `resolved_warnings`. |
| `review_state` | `pending`, `approved`, `excluded` or `saved` |
| `duplicate_matches` jsonb | |
| `duplicate_decision` | `new` or `link_existing` |
| `saved_question_id` NULL → `questions` | |
| `updated_by`, `updated_at` | |

**Staging holds incomplete data. The Question Bank never does.**
- Items without a confirmed answer, or with unresolved errors, can sit in staging indefinitely.
- They cannot reach the bank, because `admin_save_question_core` still requires 2–8 options and exactly one correct, even for drafts.

### 3.5 Access (RLS)

- **Students:**
  - Staging tables, the source bucket and papers in draft state get **no policies and no grants**.
  - Published paper metadata reaches students only through future `SECURITY DEFINER` RPCs that return titles and counts, never answers.
- **Admins:**
  - Admins with `content.edit` can read and write staging and draft papers.
  - Publishing a paper needs `content.publish`.
  - `exam_papers` and `exam_paper_questions` follow the `questions` policies from migration 018.
- **Source files:**
  - Stored in a new private bucket `question-imports` (10 MB limit, DOCX mime type only).
  - There are no `authenticated` storage policies at all. Upload and download happen only in server actions after `requireAdminPermission`, using the server-only service client, which is how audit writes already work.

## 4. Compatibility

- **Existing paperless questions:** unaffected.
  - Membership is optional and every existing column keeps its meaning.
  - Every existing question has a topic and an easy, medium or hard difficulty, and both stay as they are.
- **Existing attempts and snapshots:** unaffected.
  - No column is removed or retyped.
  - Snapshots are frozen JSON; the save, check and submit functions read only snapshots.
  - `contentChanged` still compares status and `version`, and the timestamp trigger does not bump `version`.
- **New snapshots:**
  - `topicId` and `topicName` may be `null` for unclassified questions.
  - `PracticeQuestionSnapshot.topicId/topicName` becomes `string | null`. The parser already coerces missing values, and the session view already hides the topic tag when it's empty.
  - Past-paper attempts (later) add `paperId` and `sourceNumber` to new snapshots only.
- **Existing `exams` and `exam_questions`:** left untouched.
  - Past papers and mocks may later reuse them as the *delivery* configuration (duration, attempts, window) that points at a source paper.
  - That decision is deferred to the Past Papers phase.
- **Migration 019:** the new migration replaces practice functions with `create or replace`, based on the 019 bodies. It must be applied only after 019 is confirmed installed, using the read-only check in `docs/019-practice-feedback-runbook.md`.

## 5. Everything that currently requires `topic_id`

These places must accept a missing topic. Each is changed in the phase listed.

**Database** (phase 1 migration):
- `questions.topic_id NOT NULL`, the `enforce_question_topic_subject` trigger, and the topic check in `admin_save_question_core` (006, lines 34–44).
- `student_published_subject_counts`: objective and theory counts inner-join active topics (010, lines 49–67). Unclassified questions would silently disappear.
- `student_published_topic_counts`: unchanged, since it is per topic. Add a separate unclassified count.
- `student_objective_practice_availability` and `student_start_objective_practice`: `inner join topics … t.is_active` (011, lines 266–280, 368–382, 417–441). These become a left join with `(q.topic_id is null or t.is_active)`.
- Snapshot `topicId` and `topicName` (011, lines 488–496) become nullable.
- `topic_performance` stays topic-keyed. It is unused, and unclassified questions simply don't contribute.

**Admin code** (phase 1 app changes):
- `validateQuestion` (`question-rules.ts:271`) sets `topicRequired` for drafts and publishing.
- Non-null `topicId` types in `QuestionDraft`, `CleanQuestion`, `QuestionPayload`, `QuestionBankItem` and `QuestionEditorRecord`.
- The save flow's subject check (`question-flows.ts:107-110`).
- The duplicate check keyed on `topic_id` (`question-supabase.ts:57`).
- Row types, selects embedding `topics(name)`, and mappers (`question-supabase.ts`).
- The editor's required topic select and client mismatch check (`question-fields.tsx`, `question-editor.tsx`).
- The **new-question and batch pages blocked when a subject has no topics** (`question-views.tsx:317-320, 369-372`).
- Topic display in the bank, detail and preview.
- The batch shared `topicId` (`question-batch.ts`, `question-batch.tsx`).
- The dev memory store.
- Unused but typed: the zod `questionSchema` and legacy `queries.ts`. Update or delete them.
- Per-topic counts in subject management are unaffected. Add an "Unclassified" count.

**Student code** (phase 1 app changes):
- The snapshot type (`practice/types.ts:13-14`).
- Subject detail and practice setup build topic lists from topic counts. They keep doing so, and "All topics" must now include unclassified questions (`subjects/[slug]/practice/page.tsx`, `practice-setup-form.tsx`, `student-subject-detail-view.tsx`).
- Subject-card `topicCount` is unchanged.
- The dashboard's "published objective questions under active topics" recommendation (`dashboard-data.ts:225-257`) becomes "eligible questions", ordered by `first_published_at` once available.

## 6. Eligibility rules

All modes share the **base rule**:
- active, entitled student;
- active subject;
- question `published` and `objective`;
- at least 2 options and exactly one correct.

| Mode | Additional rule | Topicless questions |
| --- | --- | --- |
| Quick / general practice ("All topics") | If the question has a topic, it must be active. | **Included** |
| Topic practice | `topic_id` equals the chosen active topic. | Excluded, because they have no topic |
| Past papers (later) | Membership of a published paper that passes the live completeness check. Delivered in `display_order`. | **Included.** Topic is irrelevant. |
| Mock exams (later) | `difficulty is not null and difficulty_reviewed_at is not null`, plus selection rules to be designed. | Included if the difficulty is reviewed |

Questions under an **inactive** topic stay excluded everywhere, as today.
- The difference between "no topic" and "inactive topic" is deliberate.
- Deactivating a topic continues to hide its questions.

## 7. Difficulty

| Label shown | Stored value | Notes |
| --- | --- | --- |
| Easy | `easy` | |
| Standard | `medium` | Display rename only. The enum is not changed. |
| Challenging | `hard` | |
| Unclassified | `NULL` | Default for new and imported questions. |

**Nothing is reclassified.**
- Existing rows keep their stored value and are shown with the new labels.
- Because the old default hides whether `medium` was ever chosen, existing rows get `difficulty_reviewed_at = NULL` (decided 2026-09-29, built in 020). They keep their label, shown as "Standard (unreviewed)" and so on, and don't count as reviewed for mocks until an editor confirms or changes them.
- Imported `Difficulty:` lines are suggestions that the reviewer confirms. Only exact label matches are offered.

## 8. Import workflow

1. **Upload** (`content.edit`):
   - The server action checks size (≤ 10 MB), extension, ZIP signature and document part, and rejects macros.
   - It hashes the file (SHA-256). A matching open batch is offered as "Resume review" instead of a new batch.
   - The file is stored in the private bucket, and a batch row plus an audit entry (`import_upload`: filename, size, hash, and no content) are created.
2. **Paper details** (one concise step after upload and extraction):
   - The admin confirms or edits subject, examination, year, paper number and type, optional session, source country, duration and instructions.
   - Only reliably extracted values are pre-filled, each shown with its source paragraph. Missing fields stay empty. Nothing is guessed; in particular, the session is never inferred.
   - Publication requires the details the selected exam mode needs (see section 3.2). The settings stay editable later.
   - A paper with the same identity is offered for reuse. The upload never silently creates a second copy.
3. **Extract into staging:**
   - Runs the extractor server-side, within the request (the documents are small), with its limits.
   - Stores items in `extracted` and a copy in `working`.
   - A malformed file sets `failed` with the rejection code and a plain explanation. Retrying re-runs extraction on the stored file.
   - Changing `extractor_version` never changes items already confirmed.
4. **Review:**
   - Reviewers edit `working`, confirm the answer (they must choose it; the candidate is only pre-selected with its evidence shown), resolve or acknowledge warnings, and choose an optional topic and difficulty.
   - They resolve duplicate matches: *create new* or *link existing question to this paper*. Linking changes membership only, never content.
   - **Bulk confirmation** (the client's convention is confirmed: a bold option is the correct answer):
     - The extractor offers bold options as answer candidates.
     - Bulk confirmation applies only to structurally valid `needs_confirmation` items. Missing or ambiguous formatting (no bold option, several bold options, partly bold text) still needs individual review.
     - It is a deliberate action showing the count, and it is audited. Nothing publishes automatically.
   - **Approved corrections:** when the client approves a correction (for example the answer and explanation for Questions 40 and 41 of the sample), the reviewer enters it in `working`. The original extracted text stays in `extracted`, and the correction is recorded in the item's review history and the audit log. The parser never hardcodes corrections for particular question numbers, and the source file is never changed.
5. **Save as drafts:**
   - One RPC per approved item, idempotent on `import_batch_items.id`.
   - In a single transaction it calls `admin_save_question_core` with `status = 'draft'`, inserts the paper membership, and sets `saved_question_id`.
   - A retry after a timeout finds `saved_question_id` and returns it, so nothing is duplicated.
   - It is audited as `create_question` with `{batchId, sourceNumber}`.
6. **Publish:**
   - Questions are published through the existing bank flow, which needs `content.publish`, individually or in bulk for eligible drafts.
   - The paper is published separately after its completeness checklist passes.

**Duplicate detection** (never an automatic merge):
- Normalise text by lowercasing, stripping rich-text markers, punctuation and whitespace.
- **Exact:** the same normalised stem plus the same set of option texts in the same subject.
- **Possible:** trigram similarity of at least 0.6 on the stem. This uses `pg_trgm`, which Supabase ships but this project has not enabled yet; enabling it would be part of that phase's migration.
- Matches are listed with their own paper memberships. Similar wording alone never links or merges anything.

**Audit:**
- Actions: `import_upload`, `import_extract`, `import_paper_confirm`, `import_bulk_confirm`, `create_question` (per saved item), `publish_question`, `publish_paper`, `import_abandon`.
- Metadata holds IDs, counts, hash and codes only. It never holds question text, answers or file content.

**Answer secrecy:**
- Students never touch staging, the bucket, draft papers, `questions` or answer keys.
- Past papers and mocks will use the same snapshot and check model as practice, so answers and explanations appear only after checking or submission.

**Retention:**
- The source file is deleted when the batch is completed or abandoned, or after `source_delete_after`. The proposed period is 30 days.
- Staging rows are kept for audit, holding extracted text but no file.

## 9. Import Centre UI plan

**Where it lives:**
- In the admin shell under Learning content → Questions → **Import**:
  - `/admin/questions/import`: the batch list;
  - `/admin/questions/import/[batchId]`: the workspace.
- It uses the existing admin tokens, dark mode, breadcrumbs and `AdminSelect` for every choice (subject, exam body, examination, session, country, paper type, topic, difficulty, filters).

**Batch list:**
- Filename, paper, status, item counts by review state, uploader and date.
- Resume and Abandon actions.
- An empty state explains the supported format.

**Upload and paper details (stepper):**
- File rules up front: DOCX only, 10 MB, no macros.
- Then a details form where each field shows "Detected in the document (paragraph N)" or "Not found, please confirm". A reused paper is shown as a notice.

**Review workspace:**
- **Desktop (≥ 1280px, wide layout):** three regions.
  - **Question list (left):**
    - Numbers with status icons and filter chips: Needs attention, Needs confirmation, Approved, Excluded, Duplicates.
    - Search, plus a progress count ("37 of 50 approved").
  - **Item details (centre):**
    - Editable question text with statements, and options with a radio for the correct answer.
    - The candidate is pre-selected, with the evidence badge "Bold in source".
    - Explanation, then optional Topic and Difficulty (default Unclassified).
    - Warnings with actions (Acknowledge, Edit, Exclude), duplicate matches, and Approve or Exclude.
  - **Source context (right):**
    - The original paragraphs with paragraph numbers and formatting marks, with the item's paragraphs highlighted and neighbours visible.
    - It shows displaced-explanation links, for example "may belong to Question 40".
- **Tablet (820px):** two columns. The list collapses into a select above the details, and source context becomes a tab.
- **Phone (360/390px):** a single column with the question switcher at the top, details, then a collapsible "Source" section. A sticky action bar holds Approve and Next.
- **Footer (all sizes):** "Save approved as drafts" with a count, and an unsaved-change guard.
- **Publishing:**
  - Publishing isn't in the workspace; after saving, it links to the bank filtered by this paper.
  - The paper page shows the completeness checklist and a "Publish paper" action (`content.publish`).
- **Languages:** all copy in EN, FR and IT.

## 10. Confirmed decisions (2026-09-29)

1. **Answer convention:** bold options are the correct answers. They are extracted as candidates, with explicit bulk confirmation for structurally valid items. Missing or ambiguous formatting needs individual review. Nothing publishes automatically.
2. **Question 40 of the WASSCE 2022 sample:** the correct answer is Arbitration. Approved explanation: "Arbitration settles a dispute by having the parties choose a neutral third person, the arbitrator, to hear both sides and give a decision. The parties usually agree beforehand to accept that decision. It fits the question because it is a peaceful, out-of-court way of resolving quarrels, and in Ghana chiefs and elders often play this role."
3. **Question 41:** the correct answer is Allegiance. Approved explanation: "Allegiance is the loyalty, faithfulness and commitment a person owes to their country and its authorities. It is shown by obeying the laws, paying taxes, defending the nation and putting national interest above personal interest."
   - Decisions 2 and 3 are approved corrections applied during review (section 8, step 4). The source stays unchanged, the original extracted text and audit history are preserved, and the parser has no question-number special cases.
4. **Examination session:** this paper stays unspecified. Future uploads get an optional session field during review. May/June or Nov/Dec is never inferred.
5. **Source country:** Ghana. Origin only, with no country-based access restrictions.
6. **Duration:** 60 minutes, for this paper's timed Past Paper mode only. It is not used for untimed practice, nor as a default for other papers.
7. **Instructions:** "Answer all 50 questions." The expected count is 50, checked against the reviewed contents before the paper is published as complete.
8. **Existing difficulty values** stay unreviewed, and **existing publication dates** stay unknown, with no backfill. Both are built in 020.

## 11. Rejected alternatives

- **Making the existing `exams` table the source paper.** Its columns describe delivery, it is referenced by attempts, and its identity rules would be muddled. The two are kept separate and linked later.
- **Auto-creating topics or leaving the "pick any topic" requirement in place for imports.** This would invent classification the source doesn't contain.
- **Copying questions per paper.** This would break the single master bank and duplicate edits.
- **Keeping difficulty `NOT NULL` with a placeholder value.** It is indistinguishable from real data.

## 12. Theory import foundation (prototype, 10 October 2026)

This section supersedes the earlier statement that theory import is wholly deferred. Only a pure local
prototype and this design exist. There is no theory migration, production action or new screen.

### Verified extraction contract

`extractPaperDocx` reuses the existing ZIP/XML validation and Word block reader. It detects explicit
Objective and Theory headings, sends the objective range through the unchanged objective extractor,
and sends the theory range through a theory-specific segmenter. The existing `extractDocx` entry point
and production Import Centre remain objective-only.

The theory output keeps these concepts separate:

- main questions, their original Word number and their source paragraph range;
- section labels/titles and shared prompts, without treating a section as a syllabus topic;
- lettered parts and nested Roman-numbered parts;
- suggested-answer headings and content blocks associated with a question or part;
- resolved list labels for answer points, which remain answer content rather than questions;
- unsupported tables, images and equations, plus boundary/scope warnings for review.

Rich text uses the existing run conversion, so paragraph order, partial bold/italic emphasis and
meaningful punctuation survive. Word list labels come from numbering definitions, levels and restart
overrides; no sample numbering ID is encoded. An explicit objective line such as `B = explanation`
now provides both an answer candidate and its explanation. A disagreement with bold-option evidence
continues to be a blocking review conflict.

Real-file results are recorded as counts and associations only; source text and generated JSON/Markdown
remain in the git-ignored local output directory. The 2022 file produced 10 main theory questions,
Sections A/B/C, 24 part nodes and 22 suggested-answer associations. The mixed 2025 file produced 50
objective questions with 200 options and 50 explicit answer candidates, followed by 10 main theory
questions, 14 part nodes and 19 suggested-answer associations. Neither file contains a detected table,
image or equation. The 2025 question 1 prompt/answer-heading scope discrepancy is preserved and flagged;
it is not corrected by the extractor.

### Import Centre extension

Keep one workflow: **Upload → confirm detected paper sections → review → Save / Save all valid drafts →
publish separately**.

- A mixed upload remains one batch, but each detected section gets its own confirmed target paper.
  The admin must link an existing compatible paper or explicitly create a draft; matching subject/year
  never silently creates or duplicates a paper.
- The immutable `extracted` JSON keeps the source tree, paragraph locations, formatting evidence and
  warnings. The separate `working` JSON holds reviewer corrections. The source DOCX is never edited.
- The theory review uses a compact tree for main question → part → nested part. Existing shared inputs,
  dropdowns, warnings and Save actions remain. Topic stays optional.
- A reviewer corrects a boundary with explicit operations such as **Treat as prompt**, **Treat as
  suggested answer**, **Move under part**, **Split**, or **Merge with previous**. These operations update
  only `working`, retain `extracted`, and are auditable. Ambiguous items cannot be bulk-saved.
- One main Save action saves one reviewed main question and its parts atomically. Save all processes only
  valid drafts and retains the current exact-version, repeat-save, duplicate and paper-order guarantees.
- Publishing remains the existing separate, permission-checked transaction. This work must not rebuild
  objective save or publication.

The current `import_batches.exam_paper_id` supports one paper only. A later additive migration should use
a batch-section table (batch, kind, ordinal, confirmed paper ID and detected metadata) and attach each
staged item to a section. Do not overload one paper as `mixed`, because objective and theory papers need
independent identity, readiness and publication.

### Minimum backward-compatible data model

Existing theory storage is useful but insufficient:

- `questions.question_text` and `model_answer` hold one flat prompt/answer;
- `theory_marking_points` is an approved rubric shape because every point requires explicit marks;
- `exam_paper_questions.section` and nullable `marks` already preserve paper membership metadata;
- `attempt_answers.theory_answer` is one legacy free-text answer.

The minimum later additive model is:

1. `theory_question_parts`: `question_id`, nullable `parent_part_id`, stable part key, source label,
   prompt, display order and nullable explicit marks. Root text remains on `questions` for compatibility.
2. `theory_suggested_solutions`: question plus optional part, ordered solution content and provenance.
   Imported suggestions enter as unapproved source material. They are never silently copied into a
   marking rubric or exposed to students.
3. Add an optional part reference and approval metadata to `theory_marking_points`; keep its positive
   `marks` requirement. It remains the approved marking rubric, not a container for unmarked suggestions.
4. For a future student theory journey, add per-part response rows rather than encoding structured
   responses into the legacy `attempt_answers.theory_answer` text column.

The three concepts stay distinct: a **suggested solution** is source reference material; an **approved
marking rubric** has explicit marks and approval; a **student response/awarded score** belongs only to an
attempt. No marks are inferred from requested point counts.

Future attempts must snapshot the full prompt/part tree, section, original numbering, paper instructions,
selection rules and marks as they existed at start. Approved solutions and rubrics go into a separate
answer-key snapshot with the same secrecy boundary used by objective attempts, and are returned only
when the selected future mode permits. Historical attempts never reread edited live content.

### Known unknowns requiring client confirmation

- The samples provide no explicit marks, overall duration, or rules about which questions/sections a
  student must answer. Those values remain NULL/unconfirmed and block paper publication where required.
- Confirm whether the supplied suggested answers are reference material only or may be promoted, after
  review, to approved model solutions. They cannot become marked rubrics without explicit marks.
- Confirm the intended correction for the 2025 question 1 individual/nation discrepancy. Until then the
  source and warning remain unchanged.

Manual marking queues, AI marking, student theory sessions and theory scores remain outside this slice.
