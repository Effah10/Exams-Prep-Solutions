# Question papers and import: phased plan

**Ground rules for every phase:**
- Work is local-first and uses new numbered migrations only.
- Each phase is verified in an isolated Postgres harness (like `scripts/local-011-verify`) plus unit tests and browser checks.
- Remote application is always a separate, owner-run step.
- Synthetic fixtures only; client documents stay out of the repository.

## Phase 0: architecture review and extraction prototype (done, 2026-09-29)

**Delivered:**
- The sample inspection report.
- The pure DOCX extractor (`src/lib/import/docx`), with 11 synthetic tests.
- The local CLI (`scripts/local-docx-extract`).
- This proposal.

No migration, route or live change.

## Phase 1: optional topics, Unclassified difficulty and publication timestamps (done locally, 2026-09-29; not applied live)

**Delivered:**
- **Migration 020** (`supabase/migrations/20260929120000_020_optional_topics_difficulty_publication.sql`):
  - nullable `topic_id`; the topic/subject trigger now skips only topicless rows, and the save function checks the same rule;
  - nullable `difficulty` with no default (NULL = Unclassified), plus trigger-maintained `difficulty_reviewed_at` and `difficulty_reviewed_by`;
  - trigger-maintained `first_published_at`, `last_published_at` and `publication_history_known` (false for every pre-020 question, with no backfill);
  - `admin_save_question_core` replaced, with the 018 wrapper and its permission checks unchanged;
  - `student_published_subject_counts`, `student_objective_practice_availability` and `student_start_objective_practice` replaced from their 011 bodies, with only the eligibility join changed. 019's functions are untouched.
- **Admin:**
  - The topic is optional in the editor and batch entry and shows "No topic assigned".
  - Difficulty offers Unclassified (the default), Easy, Standard and Challenging. Legacy values show "(unreviewed)", and the editor offers "Mark this classification as reviewed".
  - The bank topic filter gains "No topic assigned" (`topic=none`), usable with or without a subject.
  - The question page shows the first and last publication dates, or "Not recorded" for legacy rows.
  - The new-question and batch pages need a subject, not a topic.
- **Student:**
  - Nullable snapshot topic.
  - "All topics" includes topicless questions, and topic practice excludes them.
  - The setup form shows a single topic statically only when it covers every eligible question.
- **Rules:**
  - First publication is the first move into published of a question with known history.
  - Republication updates only `last_published_at`.
  - Live edits never re-date a question.
  - Callers cannot supply dates or review fields.
- **Runbook:** `docs/020-optional-topics-runbook.md`.

**Verification:**
- `scripts/local-020-verify` 65/65 covers:
  - existing rows, snapshots and a pre-020 attempt (resume, check, lock, submit) unchanged;
  - topicless save and publish;
  - rejection of cross-subject topics;
  - general versus topic practice, and inactive subject/topic exclusion;
  - difficulty defaults, the review rules and forged review values;
  - publication, republication and live-edit dates;
  - viewer and editor limits.
- `local-practice-verify` 47/47, and 47/47 with `--skip-018`. `local-018-admin-team-verify` 141/141.
- `npm test` 285 passed (2 skipped), `tsc`, lint (one existing unrelated warning), `i18n:check` and the build.
- Browser checks on the development fixtures (in-memory data, not a database): bank filters, editor, batch entry, dark theme, the view-only question page, and practice setup (no topics, one topic plus unassigned questions, a single topic, and a phone width).
- Not yet run against Supabase; see the runbook's live checks.
- `scripts/local-011-verify` still stops at 013 (no storage stub). That limitation predates 020; the practice harness covers the 011 behaviour.

## Phase 2: exam papers and paper membership

**Scope:**
- Migration `20260929180000_021_exam_papers.sql` (already applied) creates `exam_papers` and `exam_paper_questions`, with audited RPCs and SELECT-only access.
- Migration `20260930120000_022_simplify_exam_papers.sql` simplifies publication, ordering and deletion. Do not edit 021.
- **Admin UI:**
  - A paper list with a generated title, subject, year, actual question count and status.
  - A four-field draft (subject, year, paper type, time allowed), with session, country, paper number and custom instructions under More options.
  - Questions and Paper details. Several compatible questions can be added together. Display order is automatic, with Move up and Move down. Original numbers stay in each item's edit panel.
  - Publish shows a compact message. A known source total, such as 50 for Social Studies 2022, is preserved and must match. A paper without a known total needs confirmation that every intended question has been added.
  - Delete paper removes an unused draft and its links only. Published papers are withdrawn first. Referenced papers are archived. Questions and historical attempts stay.

**Also in scope (confirmed decisions):**
- New papers use WAEC and WASSCE without asking for them again. Existing exam body, examination, title and source total are preserved.
- Optional session stays NULL when unspecified. Country is shown by name. Duration and paper number are never assumed.
- Settings stay editable, and attempts keep the settings and snapshots they started with.

**Acceptance checks:**
- A duplicate identity is rejected, including when both copies have an unspecified session.
- A cross-subject member is rejected, and so are duplicate source numbers or display orders.
- Publishing fails, and names the reason, when year, paper type, time, questions, a known source total, or question eligibility is not satisfied.
- Optional metadata is not a publication blocker.
- Reordering two questions succeeds in one transaction.
- Deleting a draft leaves its questions and any historical attempts in place, writes an audit row, and is refused for published, archived or referenced papers.
- Students have no access to papers, and direct table deletion is not granted.

## Phase 3: Import Centre (staging, review, save as drafts)

**Local status (2026-09-30):** migration `20260930180000_023_question_import.sql`, admin routes, server actions, review workspace, and `scripts/local-023-verify` (8/8). Live apply not done. See `docs/023-import-centre-runbook.md`.

**Scope:**
- **One new migration:** `import_batches`, `import_batch_items` and the private `question-imports` bucket (no authenticated policies). Idempotent item-save RPCs. Optionally `pg_trgm` for duplicate matching.
- **Server actions:** upload (with limits and hash resume), the Paper details step, extract (the Phase 0 extractor), review edits, bulk confirm, save drafts, abandon, and source deletion.
  - The bold convention is confirmed. Bulk confirmation covers structurally valid items only, and missing or ambiguous formatting stays individual.
  - Approved corrections (such as sample Questions 40 and 41) are entered during review. The extracted original and audit history are kept, and the parser has no question-number special cases.
- **UI:** the workspace from the proposal, section 9.

**Acceptance checks:**
- Synthetic DOCX fixtures cover every warning code. The WASSCE sample is also run locally, but only for manual verification and never committed. It should give 50 items, 48 needing confirmation, 2 needing attention and 0 blocked.
- Uploading the same file twice resumes the same batch.
- Malformed, macro, oversize and encrypted files are rejected with plain messages and no stored batch content.
- Items without a confirmed answer cannot be saved.
- A save retried after a simulated timeout creates exactly one question and one membership.
- Duplicate matches are shown and never auto-linked.
- Audit rows contain no question text.
- A student session can't reach staging rows, the bucket or signed URLs.
- A user with `content.edit` but without `content.publish` can import and save drafts but not publish.
- Browser checks: the workspace at 1920, 1440, 820, 390 and 360, light and dark, keyboard-only review, and EN, FR and IT.

## Phase 4: student past papers

- Listing covers published, complete papers by subject.
- Timed Past Papers use Previous/Next navigation, a question navigator and saved selections. Answers remain editable until final submission.
- Before final submission, show the unanswered-question summary and require confirmation.
- Correct answers, explanations and scoring must not be exposed before submission, including through API responses.
- Timers and expiry are enforced by the server. Results, scoring and explanations appear only in review after submission.
- Started attempts retain the exact question, answer, paper-setting and ordering snapshots they began with.
- Results show the original question numbers.
- **Acceptance:** incomplete, withdrawn or no-longer-ready papers never start new attempts; answers stay hidden until submission; and existing practice is unchanged.

## Phase 5: mock exams

- A difficulty review tool (bulk confirm with audit).
- Mock composition rules use the same timed delivery contract as Past Papers: Previous/Next, navigator, saved editable selections, unanswered summary, final confirmation, server-enforced timers and no answer, explanation or score disclosure before submission.
- Results and explanations appear in review after submission. Started attempts retain their original generated-paper and question snapshots.
- **Acceptance:** only questions with a reviewed difficulty are eligible, composition is reproducible from the attempt snapshot, and expiry cannot be bypassed by the client.

### Confirmed delivery distinction (recorded now; not implemented in Phase 2)

- **Practice:** optional immediate answer checking and explanations, with the existing checked-answer locking rules.
- **Timed Past Papers and Mock Exams:** answers remain editable until final submission and all correctness data stays secret until then. Server responses before submission must not include correct-answer, explanation or scoring fields.

The student exam engine, Import Centre, PDF extraction, AI classification and mock generation remain outside Phase 2.

## Later (deferred)

The optional template (already recognised by the extractor) can be promoted to "official" with a downloadable sample whenever the client wants it. Deferred beyond that:
- PDF text layer;
- OCR;
- images, equations and tables inside questions;
- production theory import screens (the local extractor and migration 042 storage are complete; the review UI remains deferred);
- AI suggestions, always labelled as suggestions.
- Source-number cleanup during import review: source text with a leading number must be flagged for human review when the interface also displays an original question number. Preserve the source verbatim; do not strip a leading number automatically.

See `extraction-prototype.md`.

## Decision log

**Confirmed (2026-09-29).** The full text is in `architecture-proposal.md`, section 10.
1. **Answer convention:** bold options are the correct answers.
   - They become extracted candidates with explicit bulk confirmation for structurally valid items.
   - Missing or ambiguous formatting is reviewed individually.
   - Nothing publishes automatically.
2. **Question 40:** the answer is Arbitration, with an approved explanation.
3. **Question 41:** the answer is Allegiance, with an approved explanation.
   - Both are approved corrections recorded during review. The source is unchanged, the extracted original and audit are preserved, and nothing is hardcoded in the parser.
4. **Session:** this paper stays unspecified. Future uploads get an optional session field, never inferred.
5. **Source country:** Ghana. Origin only, with no access restrictions.
6. **Duration:** 60 minutes, for this paper's timed Past Paper mode only.
7. **Instructions:** "Answer all 50 questions." The expected count of 50 is checked before publishing the paper as complete.
8. **Existing difficulty values** are kept but unreviewed (built in 020).
9. **Existing publication dates** stay unknown, with no backfill (built in 020).

**Still open:**
1. **Published questions from an incomplete paper:** should they appear in general practice? Proposed: yes, while Past Papers waits for the complete paper.
2. **Source file retention:** proposed deletion 30 days after upload, or as soon as the batch is completed or abandoned.

## Theory import foundation (prototype complete, 10 October 2026)

No migration or screen was added. The local-only work adds a section-aware entry point over the existing
DOCX reader, a structured theory extractor, explicit `letter = explanation` objective support, an ignored
report command and synthetic regression coverage. The production `extractDocx` and Import Centre remain
on their existing objective contract.

Verified locally:

- 2022 theory sample: 10 main questions, Sections A/B/C, 24 part nodes, 22 suggested-answer associations,
  no unsupported content and no parser boundary warning.
- 2025 mixed sample: 50 objective questions/200 options/50 answer candidates, then 10 theory questions,
  14 part nodes and 19 suggested-answer associations. One question needs review for two related warnings:
  a part-like answer heading and the confirmed individual/nation scope discrepancy.
- No duration, marks, selection rule or answer-all instruction was inferred from either document.
- Synthetic coverage includes mixed boundaries, explicit answer/explanation lines, numbering continuation
  and restart, nested parts, numbered solution lists, ambiguous/missing answers, unsupported tables,
  conflicting answer evidence and legacy objective behavior.

## Theory import storage (local migration 042, 10 October 2026)

`supabase/migrations/20261010220000_042_theory_import_storage.sql` is additive and has not been applied
to the hosted database. It does not replace objective import, save, publication or student functions,
and it does not edit migration 041 or restore archived 032.

The migration adds batch sections in source order, nested `theory_question_parts` with stable keys and
original labels, and `theory_suggested_solutions` with an immutable extracted copy, an editable working
copy, and explicit approval. Approved rubric points stay in `theory_marking_points` and require marks.
A suggested answer is not copied into `questions.model_answer` or into a rubric. Duration, part marks,
paper marks and `exam_papers.question_selection_rule` stay null when the source did not supply them.

The same unapplied file now rejects forged staging approvals and rubrics, binds each suggestion approval
to the suggestion text and the full ancestor prompt chain, and keeps the original approver and time across
an unchanged revision and the first bank save. Rubric approval stores the approver, time and reviewed
points plus their prompt context; Save copies those values. Correction stays in staging, and Save writes
the question, parts, suggestions and rubric in one transaction. Saves update draft questions only, after
locking the question and then the paper. Saved sections cannot be relinked. Trees deeper than eight parts
and invalid root suggestions are rejected. Legacy objective RPCs cannot update or delete theory rows.
Objective correction, repeated correction, save, removal and reset still succeed.

`node scripts/local-042-theory-import-verify/run.mjs` passed 53/53 on disposable Postgres with synthetic
rows. No client document was read.

### Import Centre review (11 October 2026, local only)

The existing Import Centre now stages and reviews objective, theory and mixed documents through the 042
RPCs. Objective-only documents stay on the previous save and publication path. Theory items show the
extracted tree beside working edits, require explicit suggestion and rubric approval, and save through
`admin_save_theory_import_item`. No migration after 042 was added. Student theory sessions, marking
queues and AI scoring were not started. Stop here for owner review.

### Publication contract for approved suggestions

An approved suggestion is a reviewed copy of source material in `theory_suggested_solutions`.
It is not `questions.model_answer`. Import save leaves `questions.model_answer` null.
A future theory publication step must not copy an approved suggestion into `questions.model_answer`
unless that step is a separate, explicit decision. This pass does not publish theory papers,
start student theory answering, or build a marking queue.

### Still open for theory

1. Duration and question-selection rules for these papers. They remain unknown. Explicit marks are
   entered by an admin and are not inferred.
2. The two earlier open decisions: practice visibility of questions from an incomplete paper, and source
   file retention.
3. A rubric whose approval was cleared can still be saved, with the bank points left unapproved.
4. Papers that already share an incomplete identity are left in place. New writes with the same
   subject, type, year, paper number and normalised exam body, examination, session and country are refused.
