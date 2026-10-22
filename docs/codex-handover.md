# Codex local handover

Reviewed: 2026-10-08  
Baseline: `main` at `5f3f083` (`origin/main` at the same commit)  
Scope: local review and baseline repair. No remote connection, SQL, account change, deployment, or commit was performed.

## Readiness summary

The established admin content, Import Centre, Exam Papers, and untimed student objective-practice implementation is present and coherent. The two identified baseline defects are now resolved locally:

1. The five incomplete learning-mode remnants are preserved verbatim under `docs/archive/reverted-student-learning-032/`, outside TypeScript, test, route, and Supabase migration discovery. Nothing from that attempt is active.
2. New forward migration `supabase/migrations/20261008120000_033_exam_paper_publish_conflict_sqlstate.sql` replaces only the effective `admin_publish_exam_paper` definition and changes deterministic `PAPER_CHANGED_DURING_PUBLISH` from retryable `40001` to non-retryable `P0001`. Migration 030 remains unchanged.

All requested local checks now pass, including the isolated concurrent-publication database proof and production build. The repository is ready for the next learning brief once the owner verifies the remote 032/033 boundary and manually applies 033 when authorised.

## Repository state

The active `src/lib/student/learning/` directory and active migration 032 file are gone. Current intended local changes are this handover, the preserved archive, migration 033, and the focused concurrent-publication harness update. There are no tracked modifications to `package.json` or `package-lock.json`.

The documentation is partly historical and inconsistent with the repository. In particular, `docs/database/migrations.md` stops at 017 and parts of `docs/project-progress.md` / `docs/content-import-workflow.md` still describe later features as planned even though migrations and application code through 031 are tracked. Treat those statements as rollout history, not proof of current remote state.

## Established implementation to preserve

### Authentication and routing

- Session refresh and anonymous portal routing: `src/proxy.ts`.
- Shared authenticated-user/profile resolution: `src/lib/auth/require-user.ts`, `src/lib/auth/profile.ts`.
- Student role enforcement: `src/lib/auth/require-student.ts`; admin users are redirected to the admin dashboard.
- Admin role enforcement and access-denied handling: `src/lib/auth/require-admin.ts`.
- Live admin membership lookup, permission gate, and safe landing: `src/lib/admin/access.ts`, `src/lib/admin/landing.ts`, `src/lib/admin/permissions.ts`.
- Portal-specific login and registration/recovery actions: `src/lib/auth/actions.ts`, `src/lib/auth/portal-login.ts`, `src/lib/auth/register-flow.ts`, `src/lib/auth/recovery.ts`, with pages under `src/app/(auth)`, `src/app/(admin-auth)`, and `src/app/auth`.
- Server-protected shells: `src/app/(student)/student/layout.tsx` and `src/app/(admin)/admin/layout.tsx`. `/admin` redirects to the permission-checked dashboard; unknown admin paths stay in the admin shell.

Unresolved client signup/login work remains a backlog item: live SMTP/email delivery, redirect configuration, and signed-in verification are not established by this local audit. Do not mix those changes into the learning phase.

### Admin membership, permissions, and enforcement

- Migration 018 defines memberships, teams, invitations, permission registry, `admin_current_access`, `admin_has_permission`, `is_admin`, scoped RLS, permission-aware RPCs, and immutable audit controls.
- Server pages/actions gate through `getAdminContext` / `requireAdminPermission`; the database independently gates sensitive RPCs and rows.
- Permission definitions and navigation live in `src/lib/admin/permissions.ts` and `src/lib/admin/navigation.ts`; team queries/actions are in `src/lib/admin/team-queries.ts` and `src/lib/admin/team-actions.ts`.
- The shell and permission-state UI are `src/components/admin/admin-shell.tsx`, `admin-access-state.tsx`, and `admin-permission-gate.tsx`.

### Subjects, topics, Question Bank, and publication metadata

- Routes: `src/app/(admin)/admin/subjects`, `topics`, and `questions`.
- Shared read/write layers: `src/lib/content/queries.ts`, `manage-actions.ts`, `manage-supabase.ts`, `question-actions.ts`, and `question-supabase.ts`.
- Forms/views: `src/components/admin/content/subject-*`, `topic-*`, `question-*`, and `manage-fields.tsx`.
- Migration 020 makes topic and difficulty optional, adds reviewed-difficulty fields and first/last publication timestamps, preserves unknown legacy publication history, and enforces subject/topic consistency.
- Question creation/editing continues through the atomic database save path; publication/republication timestamps are trigger-controlled. Do not replace working publication flows merely to reorganise them.

### Exam Papers

- Routes: `src/app/(admin)/admin/exam-papers`.
- Rules, actions, and database adapters: `src/lib/content/exam-paper-rules.ts`, `exam-paper-actions.ts`, and `exam-paper-supabase.ts`.
- UI: `src/components/admin/content/exam-paper-form.tsx`, `exam-paper-members.tsx`, `exam-paper-ui.tsx`, and `exam-paper-views.tsx`.
- Migrations 021–022 establish papers and membership, unique original/source numbering, deferred display ordering for atomic moves, readiness, status transitions, and safe deletion behaviour.
- Migration 029 preserves paper order during import saves. Migration 030 supplies the transactional publication checks and promotion path. Existing manual publication success should be preserved; the SQLSTATE defect below is a narrow error-class correction, not a publication redesign.

### DOCX Import Centre and recent repairs

- Routes: `src/app/(admin)/admin/questions/import` and `[batchId]`.
- Extraction: `src/lib/import/docx/` parses DOCX locally and flags unsupported/ambiguous content rather than guessing.
- Upload/storage and orchestration: `src/lib/import/import-storage.ts`, `import-batch-actions.ts`, and `import-batch-supabase.ts`.
- Review UI: `src/components/admin/import/import-upload-form.tsx`, `import-workspace.tsx`, `import-views.tsx`, and `import-removal.tsx`.
- Migration 023 establishes private staging, extracted-versus-working payloads, answer confirmation, explicit warning resolution, duplicate decisions, individual saving, and bulk confirmation.
- Migrations 024–025 correct conflict codes and add lock timeouts. Migration 026 adds answer-change reconfirmation and guarded item/batch removal. Migration 027 adds coordinated save/publish/abandoned-import deletion. Migration 028 adds exact optimistic version guards. Migration 029 preserves original paper order. Migration 030 makes paper publication transactional. Migration 031 prevents deletion of imports whose paper is linked elsewhere.
- Preserve exact PostgreSQL timestamp versions (`src/lib/import/import-stamp.ts`), caller-seen `expected_updated_at` checks, idempotent/repeat saves, explicit duplicate decisions, protected-question reasons, deterministic lock order, transactional publication, and deletion safeguards. These repairs are deliberate and tested by the import and migration-safety suites.

### Existing student objective practice

- Subject discovery/detail: `src/lib/student/subjects-data.ts`, `src/components/student/student-subjects-explorer.tsx`, and `student-subject-detail-view.tsx`.
- Setup/session/results routes: `src/app/(student)/student/subjects/[slug]/practice`, `src/app/(student)/student/practice/[attemptId]`, and `results`.
- Server queries/actions/parsing: `src/lib/student/practice/queries.ts`, `actions.ts`, `rpc-parse.ts`, and `types.ts`.
- UI: `src/components/student/practice/practice-setup-form.tsx`, `practice-session-view.tsx`, `practice-results-view.tsx`, and `practice.module.css`.
- Migration 011 provides entitlement-gated, snapshot-based untimed objective attempts and server scoring. Migration 019 adds per-answer checking, explanations, answer locking, monotonic selection revisions, resume at the first unchecked question, and submitted/frozen attempt behaviour. Migration 020 adapts availability/start logic for optional topics.
- Correct answers are held in server/database answer-key snapshots and only returned by the feedback/submission path. Keep that boundary for all new modes.

### Entitlement, audit, and translations

- Entitlement is enforced in database functions through `has_active_entitlement`; student practice actions do not bypass it. Plan presentation is centralised in `src/lib/billing/plans.ts`, and checkout remains disabled.
- Application audit helper: `src/lib/security/audit.ts`. Admin audit rendering/labels: `src/lib/admin/audit-labels.ts` and `/admin/audit`. Sensitive admin/import/support RPCs also write database audit rows.
- Locale configuration and display helpers: `src/i18n/`; messages are `messages/en.json`, `messages/fr.json`, and `messages/it.json`. The locale cookie/action and shell language switchers are already shared.

## Design system and visual references

Reuse the existing primitives and scoped shell styles; do not add another UI framework.

- Buttons: `src/components/ui/button.tsx` for general use. Admin content screens also share compact classes in `src/components/admin/content/admin-content.module.css`; use the existing hierarchy before introducing another button variant.
- Action/create menus: `src/components/admin/content/question-bank-create-menu.tsx` and existing account menus in the admin/student shells.
- Searchable selectors and filters: `src/components/admin/content/admin-select.tsx` + `admin-select.module.css`; the general keyboard-accessible select is `src/components/ui/select.tsx` + `select.module.css`. Existing filter references include `question-bank-filters.tsx`, `support-inbox-filters.tsx`, and `student-subjects-explorer.tsx`.
- Inputs and validation: `src/components/ui/input.tsx`, `textarea.tsx`, `label.tsx`, `field.tsx`, plus coded validation/error messages in `src/i18n/validation-codes.ts`, `error-codes.ts`, and `use-coded-messages.ts`.
- Notices: `src/components/ui/alert.tsx`; admin content banners/empty panels are in `src/components/admin/content/content-parts.tsx`.
- Dialogs and confirmations: focus-trapped `src/components/ui/dialog.tsx` + `dialog.module.css`; specialised examples include `avatar-crop-dialog.tsx`, `remove-photo-dialog.tsx`, exam-paper controls, and Import Centre removal dialogs.
- Cards: `src/components/ui/card.tsx`. Badges: `src/components/admin/status-badge.tsx` and `ticket-badges.tsx`. Tables/tabs are currently feature-scoped rather than a single universal primitive; reuse the implementations/styles in the closest existing page.
- Loading/empty/error: `src/components/feedback/loading-state.tsx`, `empty-state.tsx`, `error-state.tsx`, `brand-loading-fallback.tsx`, and `src/components/student/student-content-loading.tsx`.
- Admin shell: `src/components/admin/admin-shell.tsx` + `admin-shell.module.css`, page heading in `admin-page-header.tsx`.
- Student shell: `src/components/student/student-shell.tsx`, `student-sidebar.tsx`, `student-topbar.tsx`, `student-bottom-nav.tsx`, and `student-portal.module.css`.
- Typography and global tokens: `src/app/layout.tsx` uses local Geist; `src/app/globals.css` defines shared navy/blue/green tokens. Student/admin CSS modules map those tokens into light/dark shells with keyboard focus, responsive navigation, comfortable desktop widths, and mobile safe-area handling.

Suitable visual references already in the repository include:

- Student subject/detail/practice: `docs/screenshots/student-subject-detail-desktop.png`, `student-subjects-catalogue-desktop.png`, `practice-setup-desktop.png`, `practice-question-desktop.png`, and `practice-results-desktop.png`.
- Student shell/responsive/dark-mode references: `docs/screenshots/student-bottom-nav-*`, `phase2-dashboard-*`, and `polish-dashboard-*`.
- Admin content: `docs/screenshots/phase2-exam-papers-list-desktop.png`, `phase2-exam-paper-detail-desktop.png`, and `phase2-exam-paper-detail-mobile-dark.png`.
- Admin shell: `docs/screenshots/admin-dashboard-*`, `admin-team-*`, and `admin-support-*`.

These files were confirmed present during the audit; they were not visually re-opened or re-approved in this handover.

Design rules derived from the code: preserve navy/blue/green identity, compact action hierarchy, roughly 44px minimum interactive targets, 16px mobile inputs, visible focus, responsive desktop/mobile shells, dark-mode variables, and EN/FR/IT coverage. Use the desktop content area but keep long reading/form text constrained. Avoid nested decorative cards, repeated notices, oversized primary actions, and tall wrapping filter blocks on mobile.

Browsing filters apply as soon as the choice changes. Use the shared select, chips and buttons, keep the filter and page in the URL, and refresh only the results that the filter governs. Do not replace the page with the full-screen branded loader, and do not remount the student shell, for that update. Long metric explanations belong in one accessible disclosure that starts closed. New pages follow the existing tokens and the accepted dashboard, Exams and Mock screens. Edit forms still use an explicit Save action.

## Migrations and remote uncertainty

Active local migration files are present in order from the four unnumbered foundation timestamps (001–004 by documentation convention) through 031, followed by forward migration 033. Number 032 is deliberately reserved because the reverted file's remote status is unknown:

- 001–006 foundation/security/question save
- 007 contact enquiries
- 008 onboarding
- 009–012 student content summaries and objective practice/grant repair
- 013 avatars
- 014–017 support/read receipts/pins
- 018 admin team and permissions
- 019 immediate practice feedback
- 020 optional topics, reviewed difficulty, publication timestamps
- 021–022 Exam Papers and simplified membership workflow
- 023–031 Import Centre, concurrency/version/removal/publication/deletion repairs
- 032 reserved; the unfinished file is archived outside migration discovery and must not be applied
- 033 non-retryable Exam Paper publication membership conflict; depends on migration 030, not on 032

**Remote application and migration-history status are unverified for every migration in this handover.** Historical docs contain claims about manual applications, but this audit deliberately made no remote connection and does not treat filenames, commits, or those claims as current proof. Before any later rollout, the owner should run a focused read-only inventory against the intended project and compare both schema objects and `supabase_migrations.schema_migrations`; do not infer one from the other and do not use `db push` while history is uncertain.

Suggested owner-run read-only history query:

```sql
select version, name
from supabase_migrations.schema_migrations
order by version;
```

For the immediate 030/031/032 boundary, also run this read-only object check:

```sql
select
  to_regprocedure('public.admin_publish_exam_paper(uuid,boolean)') is not null as has_030_publish,
  to_regprocedure('public.admin_delete_abandoned_import(uuid,boolean)') is not null as has_031_delete_guard,
  to_regprocedure('public.student_start_past_paper(uuid,uuid)') is not null as has_unfinished_032_past_paper;
```

If `has_unfinished_032_past_paper` is true, stop and inspect the live schema before planning the new phase; the local untracked file alone does not prove whether it was applied.

### Manual migration 033 steps

Do not run these until the owner explicitly authorises remote SQL and confirms the intended Supabase project.

1. Run the read-only history and object queries above. Confirm migration 030's publication function exists. Record whether any 032 learning RPC exists; do not apply or repair 032 from the archive.
2. Open `supabase/migrations/20261008120000_033_exam_paper_publish_conflict_sqlstate.sql`, review that its only behavioural change is the `PAPER_CHANGED_DURING_PUBLISH` SQLSTATE, then run the entire file once in the Supabase SQL Editor. Do not rerun migration 030 and do not use `supabase db push` while history is uncertain.
3. Run this read-only postcheck:

```sql
select
  position('PAPER_CHANGED_DURING_PUBLISH' in pg_get_functiondef('public.admin_publish_exam_paper(uuid,boolean)'::regprocedure)) > 0 as has_conflict_message,
  position('errcode = ''P0001''' in pg_get_functiondef('public.admin_publish_exam_paper(uuid,boolean)'::regprocedure)) > 0 as has_non_retryable_code,
  position('errcode = ''40001''' in pg_get_functiondef('public.admin_publish_exam_paper(uuid,boolean)'::regprocedure)) = 0 as retryable_code_removed;
```

All three values must be `true`. Applying the file manually does not by itself prove or repair migration-history rows; inspect history separately and do not insert or repair it without a focused owner-approved reconciliation.

## Reverted learning-phase remnants

The five confirmed files were moved without content changes to `docs/archive/reverted-student-learning-032/`. SHA-256 hashes matched before and after preservation. The four TypeScript files have a final `.txt` suffix because `tsconfig.json` includes `**/*.ts` repository-wide:

- `src/rules.ts.txt`: proposed Learn/Past Paper/Mock delivery rules.
- `src/rules.test.ts.txt`: five historical isolated rules tests.
- `src/queries.ts.txt`: proposed student papers/mock query adapters.
- `src/actions.ts.txt`: incomplete proposed actions, including the missing `poolTooSmallCount` import.
- `20261003180000_032_student_learning_modes.sql`: the original proposed migration, retained outside `supabase/migrations/`.

The archive README records the original paths and warning. No active route, source import, test glob, or migration replay discovers these files. They remain reference material only and are not implemented Learn, Past Papers, or Mock functionality.

## Forthcoming scope: reuse versus extension

- **Learn:** reuse the current objective-practice schema/RPC concepts, session/results components, entitlement gate, snapshots, revision handling, resume, and frozen results. Extend only where the clearer subject page/filter behaviour or shared multi-mode payload requires it.
- **Past Papers:** reuse published `exam_papers`, `exam_paper_questions`, original source/display ordering, admin duration, transactional publication readiness, practice snapshots, session/result UI, and entitlement. Extend with a verified student listing/start contract, database-clock deadline and auto-submit enforcement, mode-specific feedback release, and historical attempt compatibility. Do not assume the archived 032 contract is correct.
- **Mock:** reuse published master questions, reviewed-difficulty metadata, objective snapshot/scoring primitives, entitlement, and session/result UI. Extend with persistent setup, subject-only pools, explicit feedback selection, defensible reviewed-difficulty eligibility, stable selection/snapshot rules, and optional server timing.
- **Subject page/dashboard:** reuse `student-subject-detail-view.tsx`, `student-dashboard-view.tsx`, `subjects-data.ts`, `dashboard-data.ts`, pins, recommendations, and the student shell. Extend their view models rather than creating a parallel portal.
- **Automatic browsing filters:** reuse `AdminSelect` / `Select`, existing subject search/filter state and link-preservation helpers in `subjects-filter.ts` / `subjects-links.ts`. Add route/query-driven automatic filters within those patterns.

Historical attempts must remain readable. New payload parsers should default old rows to the current untimed Learn semantics. Answer keys must stay outside student payloads until instant feedback has been explicitly requested and an answer is locked, or until an end-feedback attempt is submitted/auto-submitted.

## Baseline verification

### Executed

| Check | Result |
| --- | --- |
| `npm.cmd test` | Passed: 309 tests total; 307 passed, 2 intentional live-fixture skips, 0 failed. The exact former failure, `no current database function raises a retryable SQLSTATE (class 40)`, now passes against effective migration 033. |
| `npx.cmd tsc --noEmit` | Passed after archived `.ts` files were renamed to `.ts.txt`. |
| `npm.cmd run lint` | Passed. |
| `npm.cmd run i18n:check` | Passed: 2,795 keys across all 3 locales. |
| `npm.cmd run build` | Passed with Next.js 16.3.5; compilation, TypeScript, page-data collection, and all 30 static-page generation steps completed. |
| `node scripts/local-026-save-verify/test-030-concurrent-publish.mjs` | Passed 8/8 against isolated embedded PostgreSQL after replay through 033. |

The initial `npm` commands through PowerShell were blocked by the machine execution policy before running; the checks above were then executed successfully through `npm.cmd` / `npx.cmd`.

### Fixture-only checks

No browser fixture flow was executed in this audit. Existing `/dev/*` fixture routes, screenshot files, and historical browser results were inventoried only. The archived learning-rules test passed 5/5 during the initial handover review but is not an active baseline test.

### Database integration checks

The existing `scripts/local-026-save-verify` embedded-PostgreSQL harness replayed active migrations through 033. The focused concurrent-publication test proved:

- a concurrent membership change returns SQLSTATE `P0001` with message `PAPER_CHANGED_DURING_PUBLISH`;
- that conflict leaves the paper and every involved question in `draft`;
- concurrent explanation removal and answer unconfirmation also leave all statuses in `draft`;
- after validity is restored, the paper and its two members publish, while an unlinked control question remains `draft`.

Result: 8/8 passed. The harness and every process it started were stopped. Its tracked `.pgdata` fixture was restored byte-for-byte after the run. No live Supabase connection was made.

### Not run

- Browser/server-action journeys; the request was baseline repair and the configured ordinary app target is non-local.
- Live signup/login, entitlement, publication, import, and student journeys.

### Baseline correction made

Migration 030 was not edited. Forward migration 033 repeats its `public.admin_publish_exam_paper(uuid, boolean)` definition with only the deterministic conflict SQLSTATE changed to `P0001`; permissions, lock order, `lock_timeout`, readiness checks, promotion, audit, and transactional rollback behaviour are preserved. The original migration-safety assertion was not skipped or weakened.

## Staged implementation plan

**Current local stage (21 October 2026):** AI Tutor source desk. The hosted database already has the original `054` (`supabase/migrations/20261021140000_054_tutor_source_desk.sql`), whose `admin_list_tutor_knowledge` function has eight arguments. That file is restored to that applied form and must not be edited again. Pagination is the next local migration, `supabase/migrations/20261021160000_055_tutor_source_list_pages.sql`, and it has not been applied remotely. The desk stages a private UTF-8 text or Markdown file, keeps genuine page markers, saves a draft with the revision last loaded, and approves only the revision on screen. A stale revision keeps the unsaved edit and does not retry approval. The admin library pages 20 rows once 055 is applied. There is still no student chat, voice, model call, AI scoring or adaptive learning. The note at the end of this handover is the source for what the client must supply and how to verify it.

**Next bounded stage after review:** a metered tutor answer that can speak only from `assembleTutorResponse` and must return insufficient evidence when approved support is missing. A matching citation is not a claim that the answer is correct. Still no student chat until that contract is wired, and no voice, scoring or adaptive learning.

1. **Remote baseline gate:** verify remote 032/033 history and objects read-only; when authorised, apply only migration 033 using the manual steps above.
2. **First product slice — shared mode contract plus Learn preservation:** define a backward-compatible server payload/mode parser and tests around current untimed practice, feedback release, snapshots, resume, and frozen attempts. Keep existing Learn routes working before adding new navigation.
3. **Past Papers vertical slice:** one subject's published-paper listing through timed start, ordered snapshot, server deadline/auto-submit, and post-submit results, reusing the practice session/results UI.
4. **Mock vertical slice:** persistent setup, reviewed-difficulty pool rules, feedback setting, optional server timing, snapshot selection, and submission.
5. **Student information architecture:** clarify the subject page/dashboard, then add query-driven automatic filters using existing selectors and link-state helpers; finish EN/FR/IT, mobile, dark mode, keyboard, and isolated browser/database verification.

Recommended first implementation slice after the baseline gate is the backward-compatible shared mode/payload contract with Learn regression tests. It establishes the answer-key and historical-attempt boundary needed by both Past Papers and Mock without prematurely rebuilding the working publication or practice flows.

## Objective Past Papers review slice (8 October 2026)

Migration 033 is owner-confirmed as manually applied and verified. This local slice adds `supabase/migrations/20261008150000_034_student_objective_past_papers.sql`; archived 032 remains outside migration discovery and was not restored.

034 adds a backward-compatible `learning_mode` discriminator, paper/settings snapshots, flags, student-safe paper discovery, exact ordered capture, database-clock deadlines, retry-safe finalisation, revisioned autosave, flagging, submission and post-submit review. Historical Learn rows default to `learn`; the `mock` value remains schema-compatible for historical rows, but 034 grants no Mock RPC. Expiry finalisation is deliberately limited to `past_paper` attempts. Answer keys enter the Past Paper payload only after `submitted` or `auto_submitted`.

The subject page now obtains Past Papers through the student RPC and shows year, count, duration, instructions, access/readiness state and a consistent start action. Dedicated `/student/past-papers/[attemptId]` and results routes use the existing practice layout, shared accessible dialog, question navigator and results review. Learn routes and RPCs are unchanged. Mock, dashboard restructuring and automatic filters remain queued.

### Local verification

- `npx.cmd tsc --noEmit`: passed.
- `npm.cmd run lint`: passed.
- `npm.cmd run i18n:check`: passed, 2,803 keys across EN/FR/IT.
- `npm.cmd run build`: passed; both new dynamic Past Paper routes compiled.
- Full unit run passed: 313 tests total, 311 passed and 2 intentional live-fixture skips. The focused Past Paper tests passed 4/4, covering parsing/original numbering, flags and secrecy, server-clock timer arithmetic, incompatible-payload rejection, and static migration boundaries.
- The final isolated embedded-PostgreSQL replay applied active migrations through 034. The older 011 runner required its existing Storage stub plus the auth metadata column already used by the newer 026 runner; those temporary harness/dependency edits were restored afterward. A real packaging defect was found and fixed before replay: 034 had a UTF-8 BOM at byte 1. Focused SQL checks then passed 10/10: student-safe discovery, exact original order, pre-submit answer secrecy, frozen snapshots after live paper/question changes, autosave, flags, submission, duplicate submission, expiry finalisation and late-write rejection. No live Supabase connection was used, and every database process/data directory started for the check was removed.

### Manual migration 034 procedure

Pre-check, read-only:

```sql
select version from supabase_migrations.schema_migrations
where version in ('20261003180000','20261008120000','20261008150000')
order by version;

select to_regprocedure('public.student_subject_papers(uuid)') as papers_rpc,
       to_regprocedure('public.student_start_past_paper(uuid,uuid)') as start_rpc;
```

Expected before applying 034: `20261008120000` (033) is present; `20261008150000` and both 034 RPCs are absent. The archived 032 version must be investigated if it appears; do not repair history or overwrite its objects automatically.

Apply only `20261008150000_034_student_objective_past_papers.sql` using the owner's normal migration workflow, then run these read-only post-checks:

```sql
select version from supabase_migrations.schema_migrations
where version = '20261008150000';

select to_regprocedure('public.student_subject_papers(uuid)') is not null as papers_rpc,
       to_regprocedure('public.student_start_past_paper(uuid,uuid)') is not null as start_rpc,
       to_regprocedure('public.student_latest_past_paper(uuid)') is not null as latest_rpc,
       to_regprocedure('public.student_open_learning_attempt(uuid)') is not null as open_rpc,
       to_regprocedure('public.student_learning_save_answer(uuid,uuid,uuid,bigint)') is not null as save_rpc,
       to_regprocedure('public.student_learning_flag(uuid,uuid,boolean)') is not null as flag_rpc,
       to_regprocedure('public.student_learning_submit(uuid)') is not null as submit_rpc;

select has_function_privilege('authenticated','public.student_subject_papers(uuid)','execute') as papers_allowed,
       has_function_privilege('anon','public.student_subject_papers(uuid)','execute') as anon_denied;
```

Expected: the version exists, every RPC boolean is true, `papers_allowed` is true and `anon_denied` is false. Deployment order is migration 034 first, then the application build. Do not deploy the application first because it intentionally renders the Past Papers database-update unavailable state when the RPC is missing.

Student walkthrough: open a subject, review an eligible Past Paper's year/count/duration/instructions, start it, select and change answers while autosave is active, flag questions, leave/resume without resetting the deadline, review answered/unanswered/flagged counts in the confirmation dialog, submit, then inspect score, correct answers and explanations. Repeat with an expired attempt to confirm automatic finalisation and late-write rejection before production release.

### Migration 034 hardening (8 October 2026)

Migration 034 remains unapplied and was updated directly. Save, flag and submit now lock the owned attempt before reading `clock_timestamp()` and deciding whether the deadline passed. Save and flag no longer raise after expiry scoring: they return a typed `closed` response containing the committed terminal session, and the server actions route the student to results. This makes finalisation durable and retries safe.

Expiry is **lazy**, not scheduled. There is no background worker in this repository. If the browser is closed at the deadline, the row remains `in_progress` until the student's next paper discovery/open/save/flag/submit request calls the finaliser; that request records `auto_submitted` and `time_expired` using the database clock.

Past Paper start now uses the publication lock order: sorted member questions, then paper. It rereads membership while holding the paper lock and aborts with `LEARNING_PAPER_CHANGED` if the pre-lock and post-lock sets differ. Publication already uses question then paper locks; paper edits lock the paper without subsequently waiting for question locks. The isolated concurrency checks demonstrated that start/publication complete without a deadlock and preserve the exact two-member snapshot, while a paper edit committed during a start wait is reread into the resulting paper snapshot.

Migration 034 also replaces the legacy Learn attempt assertion with the same established contract plus an explicit `learning_mode = 'learn'` requirement. Database tests confirmed that Learn get/save/check/submit all reject a Past Paper attempt with `PRACTICE_INCOMPATIBLE_ATTEMPT`; existing Learn regression coverage continued to pass.

#### Verification evidence

- Isolated PostgreSQL replay through 034 passed the existing Learn suite and the added Past Paper checks: original numbering/order, database duration, pre-submit secrecy, answer/flag resume, durable expiry, lock-wait crossing the deadline with zero answer writes, late retry, submission, duplicate submission, Learn/Past mode isolation, concurrent publication/start and concurrent paper-edit/start.
- The embedded PostgreSQL wrapper completed every assertion but its Windows shutdown cleanup did not return before the command timeout. No PostgreSQL listener/process remained afterward; the disposable `.pgdata` directory was removed manually. The wrapper's temporary `userInfo()` workaround in `node_modules` was restored.
- Full unit tests: 313 total, 311 passed, 2 intentional live-fixture skips, 0 failed.
- TypeScript, ESLint, translation parity (2,852 keys in EN/FR/IT), and the Next.js 16.3.5 production build passed.
- Database-backed browser verification is blocked: the application server actions require a Supabase HTTP/Auth/PostgREST endpoint, Docker is not installed on this workstation, and no isolated local Supabase stack is running. The available `/dev` routes are nonpersistent fixtures, so they were not substituted. Consequently the requested real-form desktop/mobile/dark-mode journey remains unexecuted; database behavior and production compilation are verified, but browser evidence is still required against an isolated Supabase stack before release.

#### Manual 034 pre/post checks

Before applying, run only the read-only history/object checks in the procedure above and confirm `20261008150000` plus every 034 RPC are absent. If archived `20261003180000` appears, stop and reconcile it separately; do not rerun or overwrite it.

Apply the final local `20261008150000_034_student_objective_past_papers.sql` exactly once through the normal authorised migration workflow. Then run the existing read-only post-check and additionally inspect the effective definitions:

```sql
select
  position('learning_mode is distinct from ''learn''' in pg_get_functiondef('public.student_practice_assert_attempt(uuid,uuid,boolean)'::regprocedure)) > 0 as learn_isolated,
  position('v_now := clock_timestamp()' in pg_get_functiondef('public.student_learning_save_answer(uuid,uuid,uuid,bigint)'::regprocedure)) > 0 as save_uses_locked_clock,
  position('''closed'', true' in pg_get_functiondef('public.student_learning_save_answer(uuid,uuid,uuid,bigint)'::regprocedure)) > 0 as save_returns_closed,
  position('''closed'', true' in pg_get_functiondef('public.student_learning_flag(uuid,uuid,boolean)'::regprocedure)) > 0 as flag_returns_closed,
  position('order by id for update' in pg_get_functiondef('public.student_start_past_paper(uuid,uuid)'::regprocedure)) > 0 as sorted_question_locks,
  position('LEARNING_PAPER_CHANGED' in pg_get_functiondef('public.student_start_past_paper(uuid,uuid)'::regprocedure)) > 0 as membership_revalidated;
```

All values must be `true`. Then perform the student walkthrough only against the intended non-production project: verify the project identifier first, start a short-duration published objective paper, confirm original numbering and the frozen duration, reload/resume after answer and flag changes, inspect network/RPC payloads for absent keys/explanations before submission, submit twice, and repeat across expiry on desktop, mobile and dark mode. Do not deploy the application before 034 is applied.

## Authentication slice (10 October 2026)

### Confirmed cause and local corrections

The reported generic registration failure was reproducible in the application error mapper: Supabase Auth error `email_address_not_authorized` was classified as `unknown`, producing the unexplained generic “try again” copy. That error is consistent with Supabase's restricted built-in email sender when custom SMTP is not connected. The hosted response itself was deliberately not called, so the exact hosted provider response remains owner-verifiable rather than inferred as proven.

Authentication settings, confirmation requirements, subscription access, accounts and migrations were not changed. Resend remains disconnected and no custom domain is assumed to exist.

The local fix:

- classifies restricted/disabled email delivery separately from invalid form data, wrong credentials, unconfirmed email, rate limits, redirect configuration and connection failures;
- shows a clear EN/FR/IT email-delivery status inside the existing registration or recovery form;
- converts rejected Supabase transport promises into recoverable form results instead of allowing a Server Action error boundary to replace the page;
- applies the same recovery to login, signup, recovery requests, password updates, profile/session checks and email-link completion;
- sends callback transport failures to a safe local login/recovery URL;
- treats an unavailable Auth service as anonymous in the proxy and optional-session resolver, keeping public auth forms renderable while protected routes still fail closed;
- preserves the explicit-Continue email callback, so link-prefetch protection is unchanged.

No resend-confirmation feature or SMTP bypass was added. “Resend” in the remaining configuration work refers to the external email provider, not a mocked or application-generated delivery path.

### Registration, profile and onboarding contract

An isolated embedded-PostgreSQL replay inserted a disposable `auth.users` row with malicious `role = admin` metadata. The existing trigger created an active `student` profile, preserved the safe full name and ignored the privileged role. The account initially had no `student_onboarding` row, matching the application design: the shell uses an empty onboarding fallback and the authenticated student persists the first row when onboarding state is recorded. The test then inserted that first row through the authenticated RLS role and confirmed `dashboard-v1` defaults.

The old 018 harness also reported one unrelated stale function-allowlist failure because it replays later migrations and its allowlist predates the newer admin RPCs. The two focused registration/onboarding assertions passed. Its Windows wrapper later hung during PostgreSQL shutdown; no listener remained, its disposable data directory was removed, and the temporary embedded-Postgres dependency workaround was restored.

### Verification evidence and limits

- Auth-focused unit tests: 44 total, 42 passed and 2 intentional live-integration skips. Coverage includes restricted email delivery, thrown transport failures, unconfirmed email, wrong credentials, inactive/missing profiles, student/admin portal isolation, staged-cookie discard, safe return URLs, callback/recovery intent and prefetch-safe completion.
- Full unit suite: 331 total, 329 passed, 2 intentional live Auth/email skips, 0 failed.
- TypeScript, ESLint, translation parity (3,256 keys in EN/FR/IT), and `git diff --check`: passed.
- Production build: passed in a disposable workspace/build directory so the owner's already-running development server and its `.next` directory were not touched. All 31 static-generation steps completed.
- Real application browser smoke against a deliberately unavailable loopback Auth target: login, registration and password recovery stayed inside their forms, displayed the connection status, re-enabled submit, and produced no browser page errors. Callback failure returned to `/login?error=connection`; `/student/dashboard` returned to `/login?next=/student/dashboard`; an external `next` URL was discarded.
- Actual Supabase credential/session/email integration was not run. Docker is unavailable, checked-in local Auth configuration disables signup, and `.env.local` targets hosted Supabase. The hosted target was not contacted. Therefore confirmed-account login, real cookie refresh across reload, provider logout, real confirmation/recovery tokens and delivery are still manual hosted checks—not fixture or mock successes.

### Manual checklist for the current hosted URL

First confirm that the intended origin is still `https://exams-prep-solutions.vercel.app`, that `NEXT_PUBLIC_APP_URL` and Supabase Site URL match it exactly, and that `/auth/callback` plus the origin wildcard are allowed redirects. Use only dedicated test accounts whose state is known; do not delete, recreate or auto-confirm existing client accounts.

1. Register a new permitted test email. Confirm that a successful request opens `/register/check-email`; if the provider returns a restricted-delivery error, confirm the form explains email delivery rather than showing generic “try again”.
2. Confirm the email once through the explicit callback Continue button. Verify the resulting profile is an active student and that onboarding begins from its empty/default state.
3. Log in with an existing confirmed active student, refresh a protected page twice, follow an internal `next` link, then log out. Confirm the protected page returns to `/login` afterward.
4. Try the same confirmed student on `/admin/login` and an administrator on `/login`; confirm neither wrong-portal attempt commits the new session. Verify legitimate administrator login lands on an allowed admin destination.
5. Check wrong password, an unconfirmed test account and an inactive test account separately. Expected messages are credentials, email confirmation required and inactive account respectively.
6. Request password recovery, open the fresh link without pre-consuming it, press Continue, change the password, and confirm the recovery session cannot open student/admin pages and is locally signed out afterward.
7. Repeat one confirmation/recovery link after use and one expired link. Confirm neither loops or spins indefinitely and both provide the appropriate login/new-link route.
8. Test `next=https://example.invalid`, `//example.invalid`, `/admin/login` and a valid same-role protected path. Only the valid same-role path may survive.

### Resend and domain work to complete later

After a domain is purchased, verify that domain in Resend, create a restricted production API key, and connect it only through Supabase Auth SMTP settings: host `smtp.resend.com`, port `465`, username `resend`, the Resend key as password, and a verified-domain sender such as `Exam Prep Solutions <noreply@your-domain>`. Do not add the Resend key to the Next.js application.

Then recheck Supabase Site URL/redirect allowlists, install the existing confirmation and recovery templates from `docs/architecture/authentication.md` (prefer the documented `token_hash` callback form for cross-device use), and test delivery, spam placement, rate limits, expiry and one-time use with isolated addresses. Until that is complete, genuine signup confirmation and password-recovery email delivery remain unverified.

## Theory import foundation (10 October 2026)

This is a local prototype only. It adds no migration, route, production action or screen and does not
change the accepted Import Centre workflow. Migration 041 was treated as applied; no applied migration
was edited and archived 032 was not restored.

### Implementation and compatibility

- `src/lib/import/docx/paper.ts` detects explicit Objective/Theory boundaries and routes each range.
- `src/lib/import/docx/theory.ts` stages main questions, sections, nested parts, suggested-answer blocks,
  source paragraphs, warnings and unsupported content separately.
- `src/lib/import/docx/index.ts` exposes the prototype as `extractPaperDocx`; the existing production
  `extractDocx` signature/result remain objective-only.
- `src/lib/import/docx/extract.ts` additionally recognises explicit objective lines in the form
  `B = explanation`. Bold-option conflicts still require review.
- `scripts/local-docx-extract/run-paper-prototype.ts` writes JSON and a hierarchy report only to the
  existing git-ignored `scripts/local-docx-extract/out/` directory. The two client files and their
  extracted text remain outside git and were not changed or sent to a service.

The parser resolves Word numbering through the document's numbering definitions, levels and restart
overrides. Main-question list families are detected structurally; sample numbering IDs are not hardcoded.
Numbered solution points stay within suggested answers. Tables, images and equations are surfaced as
unsupported review content rather than discarded.

### Real-document evidence

- 2022 theory document: 219 Word body blocks; 10 main theory questions; Sections A/B/C; 24 part nodes;
  22 suggested-answer associations; 0 unsupported items; all 10 require normal confirmation and none is
  blocked. Nested `(a)/(b)` and `(i)/(ii)` structures remain associated with their answers.
- 2025 mixed document: the Objective boundary contains 351 blocks, 50 questions, 200 options, 50 explicit
  answer candidates and no missing explanation. The Theory boundary contains 203 blocks, 10 main
  questions, 14 part nodes and 19 suggested-answer associations; 9 require normal confirmation and 1
  needs attention. No unsupported item was found.
- The one attention item is 2025 theory question 1. Its part-like answer heading is kept as answer content,
  and the prompt's individual scope versus the answer heading's nation scope is explicitly flagged. The
  source was not corrected.
- Neither document supplies explicit marks, overall duration or question-selection/answer-all rules. They
  remain unknown. Section headings were not treated as topics.

Focused synthetic tests pass 15/15 for mixed boundaries, explicit answer/explanation lines, Word numbering
and restarts, nested parts, numbered solution lists, ambiguous and missing answers, unsupported tables,
conflicting answer signals and unchanged legacy objective extraction. The full unit suite passed with 335
tests (333 pass, 2 intentional live-service skips), and TypeScript, ESLint and `git diff --check` passed.
No database/browser check is relevant because this slice has no schema or UI.

### Storage slice

The schema and isolated harness described above are now in the following section. The Import Centre review
for theory and mixed documents is in the section after the storage limits.

Full rationale, workflow and unknown client decisions are in
`docs/question-import/architecture-proposal.md` section 12 and
`docs/question-import/implementation-plan.md`.

## Theory import storage (10 October 2026)

Local additive migration only: `supabase/migrations/20261010220000_042_theory_import_storage.sql`.
It is the next file after 041. Applied migrations were not edited and archived 032 was not restored.
No remote SQL, commit, push or deployment was run.

The migration adds `import_batch_sections` in source order so an objective paper and a theory paper can
be linked independently. Nested parts live in `theory_question_parts` with a stable key and the original
label. Suggested answers live in `theory_suggested_solutions`: the extracted copy cannot be overwritten,
the working copy can, and approval is explicit. Rubric rows remain `theory_marking_points`, require a
positive mark, and are not created from a suggestion. `questions.model_answer` is left null. Unknown
duration, part marks, paper marks and `question_selection_rule` stay null.

Repeated staging and saving reuse the same item, question and part ids. Direct item updates still cannot
change `extracted`. Students cannot read or write suggestions. Objective import RPCs are unchanged.
Their item updates and deletes are refused when the row is a theory item, so they cannot approve it,
resolve its warning, or turn it into an objective bank question. Objective correction, a second
correction after another item has been saved, save, removal and reset still work on objective rows.

Hardening before rollout, still in the same unapplied file:

- Staging drops client `approvals`, `rubric`, `rubricApproval` and suggestion `approved` flags. Suggestion
  approval is written only by `admin_approve_theory_suggestion`, as `{ by, at, revision }`. The revision is
  the suggestion text plus the prompt of that part and every ancestor prompt. Editing a parent prompt drops
  descendant approvals and leaves an unrelated branch untouched. The original approver and time are kept
  when the revision is unchanged, including an approval made before the first bank save. Save copies those
  values. Working text is never stored as the extracted copy.
- Rubric approval is `{ by, at, revision }` on the working copy, written by `admin_set_theory_import_rubric`.
  The revision is the ordered points plus the prompt context of each point. Save copies that approver and
  time. A prompt or point change requires a new approval. A suggestion-only edit does not.
- Root suggestions use the same block validation as part suggestions. A tree deeper than eight parts
  raises `THEORY_TREE_TOO_DEEP` instead of being stored without its deepest parts.
- Save locks an existing question before the paper, and both must still be drafts. Published and archived
  questions and papers are refused. Once a section has a saved item, its paper cannot be changed. Save
  checks section ownership, theory kind, paper type and subject again.
- Correction updates the staging copy only. Question text, parts, suggestions and rubric reach the bank
  together in the Save transaction. A failed save leaves the previous bank row unchanged.
- There is no theory remove or reset RPC yet, so those legacy calls fail for theory rows.

Isolated proof: `node scripts/local-042-theory-import-verify/run.mjs` — 53/53 on disposable Postgres,
synthetic fixtures only. `npx tsc --noEmit` and `npm run lint` passed. The full unit suite was not
repeated because this slice adds no TypeScript production code.

Remaining limits: an unapproved rubric can still be saved, with the points left unapproved until the
rubric operation is repeated. Correcting a published or archived question updates the staging copy only;
the bank row stays until the question is draft again. Approval identity was proved for the batch owner,
because a second admin cannot approve that batch. There is still no theory remove or reset RPC.

Outstanding decisions: whether an approved suggestion may become a model answer; the 2025
individual/nation correction; and the unknown duration, marks and selection rules. Those values were not
inferred.

## Theory and mixed Import Centre (11 October 2026)

The existing Import Centre now reviews objective, theory and mixed DOCX batches. There is no separate
theory import screen. Upload uses `extractPaperDocx`. A document with no theory section still follows
the objective `finalizeExtractedBatch` path. A theory or mixed document stages sections with
`admin_stage_theory_import`, then inserts objective items with the existing item RPC.

Each detected section shows its kind, detected subject, year and paper number, and always shows duration,
marks and selection as unknown. Linking an existing draft paper is explicit. Creating a paper is offered
only while the section has no saved item, requires a subject and a four-digit year, and refuses a second
paper with the same subject, type, year and paper number before insert. That application check is the
duplicate guard when exam body and country are empty, because the database identity index does not cover
those nulls. Created papers do not receive duration, instructions, expected count, country or session.

Theory review keeps the extracted prompt beside the working prompt, including nested part labels.
Suggested answers stay unapproved until `admin_approve_theory_suggestion`. Rubric points are entered and
approved only through `admin_set_theory_import_rubric`. Save item, Save and continue, and Bulk Save call
`admin_save_theory_import_item`. Staging corrections stay in staging until that save. Publication is still
the separate objective action. No migration after 042 was required.

Verified on disposable Postgres (`scripts/local-043-theory-import-ui`, port 3011) in the real review UI:
objective-only review is unchanged, theory nested parts survive refresh, originals stay separate from
working text, an unapproved item is refused, repeated save keeps one question, mixed batches show both
reviewers in one progress view, and create-paper refuses the existing Social Studies theory paper.
`scripts/local-042-theory-import-verify/run.mjs` passed 53/53. Unit tests, typecheck, lint, localisation
and the production build were run for this slice. Student theory answering, delivery, marking and AI
scoring were not built.

Still open: no theory remove or reset RPC; a cleared rubric can still be saved unapproved; a
`prompt_answer_scope_mismatch` warning cannot be resolved and blocks save; an approved suggestion is not
a model answer, so imported theory drafts stay unpublished; objective rows in a mixed batch are not
stamped with `section_id`.

A real theory DOCX was stored, then staging threw `theory_empty_prompt` because questions 2–10 have no
stem and one parent part only holds nested markers. That exception was shown as a secure-storage failure
and left a failed batch with no questions. Staging now keeps the source label for a missing stem or
parent prompt and records a review warning. The private `question-imports` bucket is unchanged. Upload
stores the file before creating a batch, and a failed stage removes that shell without deleting saved
bank questions. The permanent five-step guide is a Tutorial dialog on Import questions only. A missing
`admin_stage_theory_import` is still logged and shown as theory storage unavailable until migration 042
is applied. Theory publishing stays unavailable.


## Personalised revision plan (16 October 2026)

Local-only first slice. No commits, pushes, deployments, remote SQL, live data changes or paid API calls. Applied migrations including 047 were not edited. Forward migration is `048`.

### Recommendation rules

1. Weak topic: at least five objective scored/checked answers whose frozen `question_snapshot.topicId` matches the topic, accuracy below 60%. Theory answers and AI draft suggestions are excluded.
2. Weak order (stable): ascending accuracy, then scored descending, subject name, topic name, topic id. Only topics with an active subject/topic and a live published objective pool are recommended.
3. Fill remaining slots (up to three active `ready` / `in_progress` / `unavailable` activities) with general subject Learn practice from pinned subject slugs; if none are pinned, active subjects with a published objective pool, ordered by name. `topic_id` is null so questions without topics remain reachable through general practice.
4. Recommended question count is the largest of 5 / 10 / 15 / 20 that fits the eligible pool, or the pool size when it is below 5. The UI shows that count before Start.
5. Completion: an activity becomes `completed` only when its linked Learn attempt is `submitted` or `auto_submitted`. Starting is not completion; completion is not mastery.
6. Ordinary plan loads never re-open a topic/subject that already has a completed activity on this plan. Explicit **Refresh recommendations** may recommend again when evidence still warrants practice. Refresh replaces `ready` / `unavailable` slots only; `in_progress` and completed history are preserved.
7. Start/resume always recheck entitlement. New starts also recheck live content. Resuming a frozen linked Learn attempt keeps the Learn snapshot contract. Client request reuse requires ownership, Learn mode, subject, topic, compatible setup and `in_progress` status; mismatched or unrelated completed attempts are rejected and never complete an activity.
8. Lock order is plan then activity on load, refresh and start. Public locking RPCs use a 3s `lock_timeout`. Content unavailability persists via a structured `status: unavailable` return (not UPDATE-then-RAISE). Tables grant authenticated SELECT only.

Not in this slice: ranking, rewards, AI Tutor, payments, or adaptive question selection.

### Pre-apply hardening (16 October  mid-afternoon)

Migration 048 was still unapplied, so the six verified issues were fixed in place (applied migrations untouched):

1. Attempt linking through `client_request_id` validates Learn compatibility; `REVISION_REQUEST_MISMATCH` otherwise.
2. Entitlement before every start/resume return, including idempotent retries.
3. Plan-before-activity locks; bounded timeouts; no deadlock masking.
4. Durable unavailable via structured payload; UI refreshes and shows the note.
5. Completed history kept; explicit refresh may re-recommend still-weak topics; ordinary reload does not.
6. Explicit revoke of authenticated INSERT/UPDATE/DELETE; SELECT-only verified in the harness.

### Files and migration

- Migration: `supabase/migrations/20261016140000_048_student_revision_plan.sql`
  - Tables: `student_revision_plans`, `student_revision_plan_activities` (RLS select-own).
  - RPCs: `student_revision_plan`, `student_revision_plan_refresh`, `student_revision_plan_start` (session identity via `revision_plan_actor`; start reuses `student_start_objective_practice`; plan payloads never include answer keys; business conflicts use non-retryable `P0001`; start lock wait bounded at 3s).
- App route: `src/app/(student)/student/revision-plan/page.tsx` (`/student/revision-plan`, not billing `/student/plans`).
- Lib: `src/lib/student/revision-plan/{types,parse,links,queries,actions,revision-plan.test}.ts`
- UI: `src/components/student/revision-plan/{student-revision-plan-view,revision-plan-actions,revision-plan.module.css}.tsx`
- Progress entry: `Open revision plan` on `student-progress-view`.
- Nav / routes: `revisionPlan` in `studentRoutes`, `STUDENT_NAV_PLAN`, shell title matching, `implementedRoutes`.
- Fixture: `src/app/dev/student-revision-plan/page.tsx` (visual only; Start/Resume call live actions and need a real session).
- i18n: `messages/{en,fr,it}.json` (`meta.studentRevisionPlan`, `student.nav.revisionPlan`, `student.revisionPlan.*`, `progress.openRevisionPlan`).
- Isolated DB harness: `scripts/local-048-revision-plan-verify/run.mjs`

### Verification evidence

| Check | Result |
| --- | --- |
| Isolated Postgres (synthetic fixtures) | `node scripts/local-048-revision-plan-verify/run.mjs` — **32/32** after hardening |
| Revision-plan unit tests | **5/5** (includes durable unavailable parse) |
| Typecheck | `npx tsc --noEmit` — pass |
| Lint | `npm run lint` — pass |

Harness coverage now also includes: SELECT-only privileges and blocked direct INSERT; mismatched request IDs; unrelated completed attempts never completing an activity; expired-access resume; concurrent start versus held plan lock (`REVISION_BUSY`); durable unavailable status; ordinary reload vs explicit refresh re-recommendation of a still-weak topic.

**Not claimed:** a signed-in browser walkthrough against a remote or owner-applied database. Migration 048 is still local-only until the owner applies it.

### Exact manual checks (owner)

1. Apply migration `048` on the intended project when authorised (do not edit applied migrations).
2. Sign in as an active entitled student → Progress → **Open revision plan**.
3. With little or no scored evidence: see general practice only; no topic labelled weak.
4. After ≥5 scored objective answers on a topic below 60%: refresh recommendations; see that topic with a reason such as "You answered 4 of 10 correctly" and the actual question count.
5. Start → existing Learn session; refresh the plan page and Start again → resume same attempt; submit Learn → activity moves to completed; Refresh recommendations keeps completed and unfinished in-progress work.
6. Repeat with expired access, another student's activity id (must fail), inactive topic, and subjects with untopiced questions via general practice.
7. Check EN/FR/IT, dark mode, keyboard focus, and 360/390px widths. Confirm mobile dashboard and configurable bottom nav are unchanged.

### Short student walkthrough

Progress → Open revision plan → read the short list (up to three) → open **How recommendations work** if needed → Start or Resume → complete the Learn session as usual → return to see the activity completed → Refresh recommendations for the next eligible work without losing an unfinished attempt.

## Progress and revision layout (16 October 2026)

Visual refinement of Progress and Revision plan. Calculations, revision rules, Learn sessions, and the student shell are unchanged. Hiding an attempt is a display preference only.

### Layout conventions

- Progress header is one row: short subtitle under the title, compact primary **Revision plan** button on the right. On a narrow screen the button wraps under the title. There is no large “About these numbers” block. Metric distinctions stay in the labels, with one screen-reader sentence on scored answers, accuracy, and unanswered.
- Primary totals sit on the surface card. Mode counts sit on the softer card directly underneath. Page gap is `0.65rem`.
- Assessment by subject and Topics to improve are equal desktop columns, tops and bottoms aligned. Each list scrolls inside a focusable region capped at `16rem` from `900px` up. Below that, the lists use their natural height. Empty states stay one short line.
- Attempt history shows five rows. Columns are subject, mode, date, result or status, and actions. Previous/Next stay compact, and the range reads `1–5 of 7`. Existing rows stay visible while the next page loads. Filters, `mode` / `subject` / `page` / `history` URL state, Back, and stale-response protection stay.
- **Hide from history** is one row action. **Hidden attempts** lists those rows and offers **Restore**. The sentence “Hidden attempts still count towards your progress.” appears once above the list. Hiding the last row of a page moves back one page.
- Revision plan puts **Back to Progress** as a compact outline button with a left arrow beside the title, and **Refresh recommendations** beside **Next activities**, with a small gap before the activity cards. One activity uses a `36rem` card. Two share a row from `720px`. Three share a row from `1100px`. Card actions sit at the bottom of the card.
- Sidebar active state is one item: the longest matching destination. Dashboard matches only its own path, so Revision plan does not highlight Dashboard.

### Hide preference

- Migration: `supabase/migrations/20261016180000_049_progress_history_visibility.sql` (new; 041 and the theory history migration are not edited).
- Table: `student_progress_hidden_attempts` (`student_id`, `attempt_id`, `hidden_at`). RLS select-own. Authenticated `SELECT` only. Writes go through `student_set_progress_history_hidden`.
- `student_progress_history` gains a fifth `p_hidden` argument. The four-argument function still exists and returns the visible list, so Progress works before 049 is applied. The hidden view and the hide action report unavailable until 049 exists.
- `student_progress_summary`, weak-topic evidence, revision completion, admin records, and result routes are not filtered by this table.

### Verification evidence

| Check | Result |
| --- | --- |
| Isolated Postgres (synthetic fixtures) | `node scripts/local-049-progress-hide-verify/run.mjs` — **10/10** |
| Progress, navigation, and revision-plan unit tests | **14/14** |
| Typecheck | `npx tsc --noEmit` — pass |
| Lint | `npm run lint` — pass |
| Localisation | `npm run i18n:check` — **3832 keys × 3** |

Isolated checks: authenticated SELECT-only and blocked direct INSERT; another student cannot hide; owner hide removes the row from visible history and lists it when `p_hidden` is true; the `exam_attempts` row remains; `student_progress_summary` JSON is identical before and after; restore returns the row; page size is 5.

Fixture browser checks on `/dev/student-progress` and `/dev/student-revision-plan` (sample data, not the signed-in database): five-row pager and `1–5 of 7`; hiding the last page-two row returns to page 1; hidden view and Restore; Learn filter URL and Back; equal Progress columns; one, two, and three revision cards; only the current sidebar item active; 360px and 390px without horizontal overflow; dark mode; EN, FR, and IT. Start and Refresh were not clicked, because those buttons call the live revision actions.

**Not claimed:** a signed-in walkthrough of hide/restore or Start/Resume against the owner’s database. Migration 049 is local until the owner applies it.

### Exact manual checks (owner)

1. Apply migration `049` when authorised. Do not edit 041, the theory history migration, or 048.
2. Sign in → Progress. Confirm the short header, **Revision plan** at the top right, five history rows, and unchanged totals.
3. Hide one attempt. Totals, topics to improve, and View results for that attempt stay as they were. Open **Hidden attempts**, read the one-line note, and Restore.
4. On the last row of a page, hide it and confirm the pager steps back.
5. Revision plan: Refresh stays beside **Next activities**; Start/Resume still open the same Learn attempt; only Revision plan is highlighted in the sidebar.
6. Repeat the header, history, and plan layout in dark mode, EN/FR/IT, and at 360px and 390px.

Stop for review.

## Authentication hardening (16 October 2026)

Duplicate signup with confirmation enabled returns an obfuscated user and no email. The register action now treats an empty identity list, a missing session, or a mismatched session as “await email” and does not create or update a profile. The check-email screen is neutral and can resend a confirmation with a 60-second cooldown. Password updates map “same as current password”, weak passwords, and a dead recovery session to specific messages. After a successful reset the recovery session is signed out locally and the intent cookie is cleared. The Continue page still exchanges the recovery code only after the button press. Email copy for Supabase is in `docs/auth-email-templates/README.md`. No migration. Do not turn off email confirmation. Paste the templates and finish Resend SMTP manually.

Stop for review.

## Contact and support email (16 October 2026)

Public contact still stores `contact_enquiries`. After a saved enquiry, the server sends one notification through the Resend HTTP API to `support@examsprepsolutions.com`, with Reply-To set to the visitor. Auth email stays on Supabase SMTP. A new student ticket still lives in the database; a notification email is extra and a mail failure does not discard the ticket. No visitor acknowledgement email. No migration. Hostinger needs `RESEND_API_KEY`, `SUPPORT_EMAIL`, and `NEXT_PUBLIC_APP_URL=https://examsprepsolutions.com`.

Stop for review.

## Dashboard and Rankings visual polish (17 October 2026)

Focused visual pass against the approved Dashboard and Rankings references. No database or migration edits (`050` / `051` untouched). No commits, pushes or remote changes.

### Navigation

- **Rankings** is restored in the student sidebar immediately after **Progress**. Single active destination. **Back to website** stays removed.
- Progress was inspected (fixture + localisation): no visible “Directory” label. Admin student directory is unchanged.

### Dashboard

- Motivation strip (streaks / weekly goal / next badge) replaces the old statistics strip once migration `052` is applied; academic statistics remain on Progress. Without `052`, the previous learning-summary strip remains as a fallback.
- **Today’s focus** section heading + soft blue recommendation panel; short practise lede; no repeated question-count copy.
- Tighter subject cards with pastel icon tints; access plan stays under subjects.
- Recent activity uses compact separator rows (not large blue blocks).
- Mobile shell preserved (hamburger + bottom nav Home / Exams / Mock / Profile).

### Rankings

- Prominent trophy heading; joined overview strip; slim filters; pastel metric tiles when a board exists.
- Leaderboard + insights headings; medal accents; highlighted **You** row; shared ranks; gap ellipsis when You sits below the top block.
- Empty state consolidated: trophy art, “Your first ranking starts here.”, one explanation, **Open Exams**. Overview values stay honest (`—` / `0`). No stacked empty panels and no fake participants.

### Fixtures (not production / not hosted DB)

- Populated: `/dev/student-rankings` — ≥6 synthetic participants, tie at rank 1, You at #12, insights, ranked papers.
- Empty: `/dev/student-rankings?empty=1`.
- Dashboard sample: `/dev/student-dashboard?pins=1&access=active&activity=1`.

### Omitted from the references (not built in the polish pass)

- Weekly Activity League, XP, rewards, streak freezes, notifications, movement arrows, speculative “two more answers” predictions. Streaks / weekly goals / starter achievements shipped separately in migration `052` (see below).

### Local proof (this pass)

| Check | Result |
| --- | --- |
| Typecheck | `npx tsc --noEmit` — pass |
| Lint | `npm run lint` — pass |
| Localisation | `npm run i18n:check` — **4053 keys × 3** |
| Unit tests (student + permissions) | **44/44** |
| Fixture browser review | Desktop 1280, mobile 390, dark dashboard; Progress checked for Directory |

Screenshots under `docs/screenshots/visual-*.png` are **fixture verification only**. They do not prove hosted-database behaviour.

### Manual checks when you choose to publish

1. Apply `050` then `051` (then `052` if publishing motivation) yourself if not already applied. Do not edit earlier migrations.
2. Confirm Rankings sits after Progress in the sidebar; Back to website stays gone.
3. Nickname on Progress; leave rankings from Settings without profile save enrolling anyone.
4. Live boards: filters, ties, waiting boards, withdrawn visibility per ranking rules.
5. Repeat EN/FR/IT, dark mode, 360/390px against the references.

Stop for review.

## Academic rankings (17 October 2026)

Migration `supabase/migrations/20261017120000_050_academic_rankings.sql`. Do not edit 001–049. Nothing has been applied to the hosted database.

Weekly Activity League, streaks, XP and rewards are not in this slice. There is no movement arrow: no historical rank snapshot exists, so none is invented.

### Rules

- Only a completed objective Past Paper can rank. Learn, every Mock mode and theory do not.
- `ranking_settings.launch_at` is set to `clock_timestamp()` when this migration is applied. An attempt that started before that time is never eligible.
- Rankings are optional. The student chooses a nickname of 2–20 characters. It cannot be their full name, email, email local-part, or a nickname that contains their phone number. The field is never prefilled from the full name.
- Consent, nickname, paper version and competitive conditions are frozen on `exam_attempts` when the Past Paper starts. Turning rankings on later cannot make that attempt eligible. A retried start with the same client request id does not freeze again.
- The comparable cohort is a SHA-256 of the frozen duration, paper id, objective scoring rule, and the captured question membership and content. The same paper id with a changed duration or question content is a new cohort. Older cohorts stay.
- The ranking score is the existing exam percentage, `round((objective_score / maximum_score) * 100, 2)`. Scoring itself is unchanged.
- Competition rank is 1, 2, 2, 4. Equal scores share a rank. Time taken is not a rank. Pagination may order ties by the opaque entry id.
- Ranks and Top percent are returned only when at least five entries are publicly visible. Below that the board says it is waiting and shows the real count. Top percent is `ceil(100 × people at or above this score / participant count)`, using the top of the tied group.
- The board shows that cohort’s participant count and average. Copy says this is not a national standing.
- One ranking entry per student per paper: the earliest eligible completion, ordered by submission time and then attempt id. Direct recording and reconciliation use that same rule, including when two submissions run together. A later recording cannot keep the slot, and an excluded first result is not replaced by a later attempt. A ranking error after the score is stored does not lose the exam. `student_reconcile_ranking`, and opening Rankings, retry with the same rule. Expiry auto-submit uses the same score and eligibility path.
- If the participation row cannot be locked while a competitive Past Paper is starting, the start returns `RANKING_BUSY` and rolls back the new attempt. The student can retry. A start that successfully reads “not participating”, or a repeat of a start that already exists for that client request id, keeps the existing behaviour.
- Leaderboards are inside the signed-in student portal and the rankings page is `noindex`. Responses contain nickname, rank, score and cohort display statistics. They do not contain email, full name, phone, student id, another student’s attempt id, profile photo or answer keys. The public id is the ranking entry id.
- Hiding an attempt in Progress does not change eligibility or the score.
- Leave rankings stores `last_withdrawal_at`. Joining again clears only the current withdrawal flag and does not clear that time. An attempt that started at or before it stays hidden if it is submitted or reconciled after the student joins again. Joining again does not unhide old entries and does not open a new first attempt for that paper. Pausing new papers does not hide entries already visible.
- The frozen nickname stays as the historical value. An authorised admin can redact the displayed nickname without rewriting it or the exam.
- Inactive accounts, pending deletion and attempts that are no longer submitted or auto-submitted drop off the public board. Admin exclusion is a ranking flag with a required reason and an audit row. It does not change the exam score or the submitted answers.
- Permission key: `rankings.moderate`. It requires `students.view`, is delegable, and is sort order 24. A sub-admin with only `students.view` cannot moderate.

### Local proof

`node scripts/local-050-academic-rankings-verify/run.mjs` replays the local migrations on disposable Postgres (port 55470) and passed 49/49 after `051`. That run covered consent, the launch cutoff, separate cohorts, the earliest eligible completion when recording of the first result fails and a later result is saved, reconciliation of that same slot, two simultaneous submits, retry, ties, Top percent, average, the five-person threshold, speed not changing rank, hidden Progress history, withdrawal then rejoining before submit and before reconcile, permission-checked exclusion and reinstatement with audit, nickname redaction, inactive accounts, mock and theory exclusion, expiry auto-submit, a lock timeout that still saved the exam, a participation lock timeout that left no attempt behind, an intentional noncompetitive start, automatic board selection with overview and papers list, and a student payload without private identity or answer keys.

Browser checks for the refined layout use the fixture pages: `/dev/student-rankings`, `/dev/student-dashboard` and `/dev/student-progress`. Those screens do not read the database. The bottom nav is still Home, Exams, Mock and Profile. There has been no signed-in walkthrough against a database.

Unit tests for rankings, permissions and dashboard navigation passed. `tsc --noEmit`, `npm run lint`, `npm run i18n:check` (4046 keys × 3 locales) and `npm run build` passed.

### Manual checks when you choose to publish

1. Apply `20261017120000_050_academic_rankings.sql` yourself. Do not edit earlier migrations. The launch time is the moment this file is applied.
2. As a super admin, grant `rankings.moderate` only to people who should hide or restore entries. Confirm a sub-admin with Students view alone cannot open moderation.
3. Sign in as a student. On Exams, confirm the ranking line before Start. Choose a nickname that is not the student’s name. Start an objective Past Paper and submit it.
4. Open Rankings from Progress. With fewer than five eligible students the card waits and shows the count. With five or more, confirm shared ranks, Top percent, the cohort average and the version note.
5. Submit the same paper again with a higher score. The ranked score stays the first one.
6. Hide that attempt in Progress. The ranking stays. Leave rankings, then join again. The old entry stays hidden. Submit the attempt that was already open, or reconcile one that finished while withdrawn. It stays hidden, and a new attempt on that paper does not replace it.
7. In Admin → Rankings, exclude an entry with a reason, confirm the exam score is unchanged, then reinstate it. Redact a nickname and confirm the attempt record still has the original frozen name.
8. Repeat the student screens in dark mode, EN/FR/IT, and at 360px and 390px.

Stop for review.

## Student motivation — streaks, weekly goals, achievements (17 October 2026)

Migration `supabase/migrations/20261017160000_052_student_motivation.sql`. Do not edit 001–051. **Nothing from 050 / 051 / 052 has been applied to the hosted database in this work.** Local only: no commits, pushes, deployments, remote SQL or paid calls.

### Required application order

1. `20261017120000_050_academic_rankings.sql`
2. `20261017140000_051_ranking_overview.sql`
3. `20261017160000_052_student_motivation.sql`

`052` depends on existing attempt/answer completion paths (and coexists with rankings). Apply after `051` when publishing. Keep all three unapplied remotely until you choose to publish.

### Scope shipped

- Current streak, best streak, weekly study goal (five distinct study days Mon–Sun), four starter achievements.
- Dashboard motivation strip + Achievements card (View all → accessible dialog). No new sidebar destination.
- Compact study timezone control in Settings (default Africa/Accra when unset).
- Not built: Weekly Activity League, XP, rewards, streak freezes, notifications, custom weekly goal settings.

Motivation never writes exam scores or ranking rows. Recording failures are swallowed via `motivation_try_record` so submissions still succeed.

### Exact qualification rules

A qualifying session is a **completed** objective Learn, Mock or Past Paper attempt with **≥ 5 qualifying answers**, counted once per `attempt_id`:

| Delivery | Qualifying answer evidence |
| --- | --- |
| Learn | `attempt_answers.checked_at` set by server check |
| Mock instant feedback | `checked_at` set by server check |
| Past Paper | Saved selection (`optionId`) present at submission (`answered_at`) |
| Mock results-at-end | Saved selection present at submission |

Excluded: theory, abandoned/in-progress, empty submissions, sessions with fewer than five qualifying answers, unsupported modes.

**Daily streak credit:** local calendar day of answer activity evidence inside that qualifying completed session — not the later clock time of lazy expiry finalisation. If `expires_at` is set and evidence is after expiry, evidence is capped at `expires_at`.

**Current streak:** consecutive credited days ending on today or yesterday in the student’s study timezone; otherwise 0. **Best streak:** longest consecutive run of credited days.

**Weekly goal:** “Study on 5 days this week” — distinct local days in the Monday–Sunday week, max one day credit per local day even if multiple sessions run that day. Progress bar capped at 100%. No custom goal UI in this slice.

**Achievements (persistent, retry-safe, `rule_version` + `earned_at`):**

1. `first_session` — one qualifying completed session.
2. `seven_day_streak` — seven consecutive qualifying days (current or best).
3. `hundred_questions` — 100 distinct objective `question_id`s answered in qualifying sessions (repeats do not inflate).
4. `consistency_bronze` — meet the five-day weekly goal in two consecutive **completed** calendar weeks (current incomplete week excluded).

“Next badge” is the first unearned badge with real progress; when all four are earned, the strip shows the completed state.

### Historical-data policy

Prospective only. `motivation_settings.launch_at` is set to `clock_timestamp()` when `052` is applied. **Each answer’s evidence timestamp** (`checked_at` or `answered_at`) must be on/after `launch_at` before it counts toward qualifying answers or distinct-question credits. An attempt with four pre-launch answers and one post-launch answer yields one qualifying answer and does not credit. No invented historical streaks or backdated awards.

### Reconcile and locks (hardening before rollout)

- Permanently ineligible completed attempts are written to `motivation_session_skips` and excluded from the next reconcile batch, so they cannot starve later missed qualifying credits behind the limit of 50.
- Motivation lock waits use a bounded `lock_timeout` of 3s (`motivation_set_lock_timeout`). `motivation_record_attempt` returns `busy` on lock failure (no skip). `motivation_try_record` still swallows errors so exam submission is never rolled back. Dashboard reconcile/summary catch lock failures and continue. Timezone updates raise `MOTIVATION_BUSY` instead of waiting unboundedly.

### Timezone transition rule

- Day/week boundaries use server timestamps interpreted in a persisted valid IANA `profiles.study_timezone`, defaulting to `Africa/Accra` when null/invalid.
- Each credited row freezes the `study_timezone` and `activity_day` used at credit time.
- Changing timezone updates the preference for **future** credits only; past `motivation_day_credits` / session credit days are never rewritten, so credit cannot duplicate by shifting the map of old UTC instants onto new local dates.

### Dashboard integration

- Live: `student_motivation_summary` (light bounded reconcile of up to 50 uncredited, non-skipped attempts, then indexed reads). Fallback learning-summary strip if the RPC is missing.
- Fixtures (not DB): `/dev/student-dashboard` (populated motivation) and `?motivation=0` (empty). Academic stats remain on Progress.
- EN / FR / IT keys under `student.motivation` and Settings timezone strings.

### Local proof

| Check | Result |
| --- | --- |
| Isolated DB | `node scripts/local-052-motivation-verify/run.mjs` — **25/25** (prior suite plus: spanning-launch 4+1 answers not credited / no question credits from that attempt; 50 permanent skips then reconcile of a missed qualifying credit; record `busy` under attempt lock timeout; timezone `MOTIVATION_BUSY` under profile lock) |
| Unit | `src/lib/student/motivation/motivation.test.ts` — **4/4** |
| i18n | `npm run i18n:check` — **4092 keys × 3** |
| Lint | `npm run lint` — pass |
| Typecheck / build | `npx tsc --noEmit` and `npm run build` — pass |
| Broader unit run | **419 pass / 2 skipped / 0 fail** |

### Integration gap

There has been **no signed-in completion → live dashboard walkthrough** against a database with `052` applied (hosted or long-lived local). Fixture pages prove layout only. Use the isolated verify script plus a manual Learn/Past Paper submit after you apply `052` locally if you want end-to-end UI confirmation.

### Manual checks when you choose to publish

1. Apply `050` → `051` → `052` yourself. Do not edit earlier migrations. Motivation `launch_at` is the moment `052` is applied.
2. Confirm Dashboard shows the motivation strip and Achievements (not invented numbers). Progress still shows academic statistics.
3. Complete a Learn session with five **checked** answers; confirm streak/day credit. Confirm a Learn submit with only saved (unchecked) selections does not credit.
4. Complete a Past Paper with five selections; confirm credit and that percentage/ranking are unchanged.
5. Two qualifying sessions on the same local day: weekly goal increases by at most one day.
6. Change study timezone in Settings; confirm past day credits stay frozen and new activity uses the new zone.
7. Open Achievements → View all; confirm earned / in progress / locked and Next badge progress. EN/FR/IT, dark mode, 360/390px, keyboard and reduced motion.

Stop for review.

## Student experience polish — watermarks and completion celebration (19 October 2026)

Local UI polish only. No migration edits, commits, pushes, deployments, remote SQL or paid services. Dashboard layout, scoring, answer saving, timers and ranking rules are unchanged.

### Watermarks

- Reuses the existing `StudentExamWatermark` + `studentExamWatermarkHost` (profile full name from the server). No second implementation and no extra personal fields.
- Wired into Learn/practice sessions (previously Mock/Past Paper only), objective results review bodies, and theory results cards. Question content, options and explanations sit above the decorative layer (`questionSurface` / `reviewReading`) so clicks, keyboard focus and readability stay intact.
- Density, placement and branding match the Exams/Mock watermark CSS (desktop dual placement, mobile column, dark-mode opacity).

### Completion celebration (approved dialog overlay)

Recreated against the approved gold-trophy reference as a centred Dialog overlay over the live results page (not a flattened screenshot). Local only — no commits, pushes, deployments, remote SQL or migrations.

- **Chrome:** Shared accessible `Dialog` (`chrome="bare"`) with focus trap, Escape, focus restoration, floating close, translucent navy blurred backdrop (`backdropClassName`). Results page remains underneath; score summary is not replaced by a second inline celebration.
- **Artwork:** Original local SVG `public/brand/celebration-trophy.svg` (gold cup, emerald ribbons, soft halo, stars). Licence note in `public/brand/CELEBRATION_TROPHY_LICENSE.txt`. No remote hotlinks or emoji substitute.
- **Copy / data:** “Session complete!” / “One more step towards your goals.” / `{subject} • {mode}` (Learn default mode label “Quick Practice”; Mock/Past Paper use their real timing/badge labels) / green ring with actual % / “{correct} of {total} correct” / navy “View my results” with arrow. Expiry: “Time’s up” + saved-answers lede. Empty: neutral, no invented score. Theory awaiting assessment still has no objective celebration.
- **Motion (CSS only):** backdrop ~200ms fade-in; dialog scale/up ~300ms; trophy one bounce then settle; short gold/green/navy particle burst (~1.4s, no loop); ring fill ~800ms; auto-dismiss ~4s with thin progress bar. Pause auto-dismiss on pointer hover; cancel on keyboard/touch interaction inside the dialog. Reduced motion: static dialog + ring, no bounce/confetti/auto-dismiss; manual close only; no countdown announcements.
- **One-shot:** Still only after server-confirmed submit/expiry via `markResultsCelebration` / `consumeResultsCelebration`. Refresh, Back, historical opens and remounts do not replay. Failed submit does not mark.

**Honest visual diffs vs approved reference:** original SVG trophy is close but not pixel-identical (ribbon ends and star shapes are slightly simpler); auto-dismiss progress bar is a thin bottom track rather than an ultra-subtle edge hairline; Learn celebration meta uses “Quick Practice” to match the reference while the results badge still says “Untimed practice”. No animation recording was captured in tooling (static screenshots only).

### Small dashboard / results fixes

- Results review chips: All / Incorrect / Unanswered with live counts and immediate filtering; original numbering and `<details>` expansion preserved; primary next action remains Practise again.
- Achievements card: only the actual next badge is labelled “Next”; other progressing badges say “In progress”.
- Streak hint: “A little practice each day adds up.” (EN/FR/IT).

### Local proof

| Check | Result |
| --- | --- |
| i18n | `npm run i18n:check` — **4109 keys × 3** |
| Typecheck | `npx tsc --noEmit` — pass |
| Lint | `npm run lint` — pass |
| Practice fixture tests | `fixtures.test.ts` / `types.test.ts` — pass |
| Build | `npm run build` — pass |

**Fixture demos (not database-backed):**

- `/dev/student-practice/results?celebrate=1&hold=1` — Social Studies, 80%, 4 of 5, forced celebration held open for visual QA.
- `/dev/student-practice/results?celebrate=1` — same fixture with ~4s auto-dismiss.
- Add `&theme=dark` for dark mode. Screenshots under `docs/screenshots/celebration-dialog-*.png`.

**Gap:** no signed-in browser walkthrough against a live database in this pass — confirm submit → celebrate-once → refresh quiet manually when reviewing. No short motion recording (tooling limited to stills).

### Manual checks when you review

1. Finish a Learn session: celebration dialog once; refresh/Back does not replay; results stay behind the overlay then remain after dismiss.
2. Open historical results: no celebration; chips filter Incorrect/Unanswered with real counts.
3. Expiry auto-submit (Mock/Past Paper): “Time’s up” messaging; score still from the server.
4. Theory results: watermark on responses; no objective trophy celebration while awaiting assessment.
5. Hover pauses auto-dismiss; keyboard/touch cancels it; Escape / close / “View my results” dismiss immediately with focus restored.
6. EN/FR/IT, dark mode, 360/390px, reduced motion (static trophy/ring, manual dismiss only).

Stop for review.

## AI Tutor foundation — knowledge storage and retrieval (21 October 2026)

Migration `supabase/migrations/20261021120000_053_tutor_knowledge.sql`. Do not edit 001–052. **Nothing from this file has been applied to the hosted database.** Local only: no commits, pushes, deployments, remote SQL, paid model calls, or downloads of curriculum documents.

053 does not read rankings or motivation tables. When you choose to publish, still apply `050` → `051` → `052` → `053` so history stays in filename order. Do not apply 053 ahead of those three while they are unapplied.

### What this slice reuses

- Admin permissions `content.view`, `content.edit` and `content.publish`, checked again inside the database functions.
- `has_active_entitlement` for student retrieval. An inactive student is refused. A student with no current trial or subscription receives an empty result.
- `admin_write_audit` for save, approval and withdrawal. The audit metadata does not store section text.
- Subjects as the subject key. The shared Ghana question bank is not a fallback. A request for one country, curriculum, subject, level, language or version never returns another.
- `ai_usage_logs` and `subscription_plans.ai_daily_limit` stay as they are. This slice does not write a usage row and does not call `AiProvider`. A future model call should log feature `tutor` there. Theory-marking runs stay separate and are not tutor knowledge.
- Passage text is reference data. The future system instruction is the fixed string `TUTOR_SYSTEM_BOUNDARY`. Document text is never copied into it.

### What is stored

One source is a country, curriculum code, subject, level code, language (`en`, `fr` or `it`), document title and resource kind. Kinds are `syllabus_objective` and `teaching_explanation`. A syllabus states an objective. It is not a teaching explanation.

Each source has versions in `draft`, `approved` or `withdrawn`. Only one draft and one approved version can exist at a time. Approving a second version is refused until the current approved version is withdrawn. Withdrawn text stays in the database and is absent from later retrieval. Approved section text cannot be edited. Provenance is a public citation label, an optional staff note, and an optional `https` address that is stored and not fetched. Acquisition is `manual` only.

Sections keep a label, order and page range. A citation uses those fields. A missing page stays null. It is not invented.

`content_sha256` is the revision of the provenance label, the staff note, the source address and the section bodies. The first save of a draft sends no revision. Every later save must send the hash currently stored. Approval must send the hash the publisher reviewed. A mismatch raises `TUTOR_STALE` with SQLSTATE `P0001` and does not write, so a concurrent edit cannot be approved unseen.

Answer keys, marking guides, unapproved suggested solutions, theory AI suggestions and student identity are not columns of these tables and are not searched.

### Locking

Saving, approval and withdrawal all lock the source row, then the version row, and re-read status and content after both locks. `lock_timeout` is 3 seconds. `lock_not_available` and `deadlock_detected` become `TUTOR_BUSY` with SQLSTATE `P0001`, so the caller does not receive a retryable class-40 error. Approved section text remains immutable.

### Retrieval

The method is `lexical_overlap_v1`. It counts shared words of at least three characters after a small stop list. **It is not semantic search.** It does not use embeddings or a model. A paraphrase that does not repeat the section’s words does not match.

Caps: 500 characters in the query, 12 query words kept in alphabetical order, 4 passages, 700 characters from the start of each section. The page numbers still describe the whole stored section. If more than four sections match, the result says so.

Students call `tutor_retrieve_knowledge` only. They cannot select the tables, read drafts, or approve anything. `anon` and `service_role` have no table grant. Server actions in `src/lib/admin/tutor-knowledge-actions.ts` repeat the permission check before the same functions.

### Future response contract

`assembleTutorResponse` builds the contract from retrieved passages only.

- `citations_available` and `citationsMatchScope: true` when at least one citation matches the requested scope and the requested kind (a teaching explanation for teaching, a syllabus objective for an objectives question). That match only means the passage was approved for that country, curriculum, subject, level and language. It does not show that an answer is correct, complete or curriculum-aligned.
- `insufficient_evidence` with an empty citation list when nothing approved matches, the student is not entitled, or the only match is a syllabus objective and the request is for teaching (`syllabus_only`). The syllabus can be listed as context. It is not sent to a future model as the answer.
- `answer` is always null and `answerVerified` is always false. No citation is added that was not retrieved. `semanticSearch` is false. The contract does not have a `curriculumAligned` field.

### Admin source desk

Migration `supabase/migrations/20261021140000_054_tutor_source_desk.sql` is the applied desk migration. It depends on 053 and does not edit 001–053. Its list function is `admin_list_tutor_knowledge(text, text, uuid, text, text, text, text, text)`. It returns `{ items }` and stops at 100 rows. That signature is what the hosted database has. Do not change the file again.

Pagination is `supabase/migrations/20261021160000_055_tutor_source_list_pages.sql`. It drops that eight-argument function and creates one ten-argument function, with `p_limit` defaulting to 20 (maximum 100) and `p_offset` defaulting to 0. The result is `{ items, total }`. An eight-argument call still works through those defaults. The two signatures are not left in place together, so PostgreSQL cannot treat an eight-argument call as ambiguous. Rows are ordered by title, or by filename when a staged file has no title, and then by source id, or by original id for a file that is not linked yet. The page and the JSON array use that same order. When several files are linked to one source, the list keeps the newest `created_at`, and the greatest id when those times are equal. 055 does not change tables, rows, or the other desk functions.

The desk is at `/admin/tutor-sources`. `content.view` lists and reads. `content.edit` stages a file and saves a draft. `content.publish` approves and withdraws. No new permission was added.

The library shows the title, one short subtitle, search, subject and status, with kind, language, country, curriculum and level under More filters. Search waits about 300 ms and keeps the current rows until the newer result arrives. Filters live in the URL. The screen shows the real range and only a previous or next page that exists. That paging needs 055.

Add and review stay on one editor. Document shows the file, title, subject, material type, source or publisher, curriculum, country, level and language. Country starts as Not selected and is stored as null until the admin chooses one. Review shows that metadata as a compact summary with Edit details, then the extracted sections and their page references. The metadata form is not repeated there. Save and continue saves first and then opens Review. The Document and Review steps can also be opened without saving, and the typed values stay. Edit details does the same. A link away from the editor asks Stay or Discard in the shared dialog. Closing or reloading the tab still uses the browser warning.

A save that still misses an approval field stays on the staged file. Review names that field, and the banner repeats it, so a saved file does not look ready for approval. A save with every required field writes that same draft onto the file and then runs the existing conversion for the revision just stored. The editor opens the resulting source at `/admin/tutor-sources/[sourceId]`. Approve is shown only to a publisher looking at that clean saved revision. The conversion does not approve the draft. A stale revision, an unreviewed replacement, a missing permission and a server error stay blocked and name that reason.

One primary action is shown: Save and continue when the text can be saved, Save draft for incomplete work, Approve on a clean saved draft, or Back to sources after approval. Save correction draft remains available on an approved version. That correction does not publish and does not replace the approved version. Approval of the correction is refused with `TUTOR_APPROVED_EXISTS` until the approved version is withdrawn. Withdrawal is in More actions and uses the shared confirmation dialog with a reason of at least 8 characters.

Each editable draft section has a remove button named with the section. A blank section added on this page is removed immediately. Any other section asks in the shared dialog first. The removal stays on the page until Save succeeds, and the other sections keep their page references. Approved sections have no remove button. Changing them requires the correction draft.

Test source search stays collapsed under that name. It uses the saved country, curriculum, subject, level, language and material type of the open document. It does not ask for those details again. While a search is running the panel says Searching, and Save and Approve stay available. A match shows the source title, the section and the genuine page reference. Other results say no matching approved content, or that the saved scope has no approved content. A failure says Search failed and offers Retry. The server logs `[tutor-source-search]` with the error code and message, not the query. A draft or withdrawn document says that this text is not included, because only approved sources are searched. `answer` stays null and `answerVerified` stays false. Approved sources can be retrieved by the tutor. They are not added to exams.

The shared admin sidebar hides its scrollbar with `scrollbar-width: none` and still uses `overflow-y: auto`. Focusing a navigation item scrolls it into view. The mobile drawer uses the same navigation.

An original file is UTF-8 `.txt` or `.md`, at most 1,500,000 bytes. The bytes live in `tutor_knowledge_originals`, which has no grant to `public`, `anon`, `authenticated` or `service_role`. Staging and reading go through security-definer functions. The list and the audit row store the filename, size and hash. They do not store the bytes or the section text. A trigger refuses a change to the bytes, the hash, the filename or a second source link.

Page numbers come only from lines such as `--- page 2 ---` or `--- page 2-3 ---`. A missing marker, or a range that cannot be a page, stays blank. The extractor does not choose syllabus or teaching. The admin does. A syllabus objective and a teaching explanation remain different sources.

Save sends the revision last loaded. The first save of a draft sends no revision. A correction of an approved version also sends no revision, so 053 creates a new draft and leaves the approved row unchanged. Approval sends only the hash on screen, and only when the form has been saved. `TUTOR_STALE` keeps the unsaved edit and offers Load latest. The screen does not approve again with a newer hash.

The retrieval preview lists approved passages from `lexical_overlap_v1` through `previewTutorDeskFlow` and `admin_list_approved_tutor_sections`. When the open document has a material type, only that type is shown. It is labelled as matched passages. `answer` stays null and `answerVerified` stays false. It is not a model reply. No new migration was added.

### Local proof

| Check | Result |
| --- | --- |
| Isolated database, 053 | `node scripts/local-053-tutor-knowledge-verify/run.mjs` — **60/60** on disposable Postgres (port 55473). Approval, withdrawal, scope, permissions, concurrent save against approval, stale drafts, immutable approved text, and `TUTOR_BUSY` / `TUTOR_STALE` as `P0001`. |
| Isolated database, 054 then 055 and 056 | `node --experimental-strip-types scripts/local-054-tutor-source-desk-verify/run.mjs` — **64/64** on disposable Postgres (port 55474). An incomplete staged file stays unlinked. Completing it through `promoteTutorWorkspaceFlow` — the function the save action calls after the permission check — writes that draft, converts that revision, reloads the source, approves it, and finds the section with its real pages. Converting the completed form straight against the incomplete revision is refused. The database is built through the original eight-argument 054, a staged file is listed without a total, and a ten-argument call does not exist. 055 is then applied on that same database. One ten-argument function remains, the staged file is still there, an eight-argument call returns `total`, a page past the total is empty, and execute stays with `authenticated`. Five sources with one title and five unlinked files with that same filename are paged two at a time: each row appears once, and repeating the requests returns the same order. The newest linked file is chosen by `created_at`, then by id when the times match. 056 is applied on that same database. An incomplete draft is stored with a null country, subject and provenance, and reading it back returns the same title, text and revision. A second save without that revision is `TUTOR_STALE`. A viewer cannot save or delete. Replacing an unlinked file keeps the typed title, clears the stored sections, marks the extraction unreviewed and changes the revision. Reload of that file uses the new file text. Replacing a linked original is `TUTOR_PROTECTED` and the bytes stay. Conversion of an older workspace revision is `TUTOR_STALE` and the newer text stays. Conversion before the extraction is saved is `TUTOR_REVIEW`. A conversion that fails inside the draft save leaves the file unlinked and the workspace in place; saving the reviewed text and converting again links one draft and removes the workspace. There is no public discard function. Save and Test source search in this run call `saveTutorWorkspaceFlow`, `convertTutorWorkspaceFlow` and `previewTutorDeskFlow`, which are the functions the server actions call after the permission check. An approved passage is returned. A draft whose text contains “blocked drains” is not returned. Saving that draft without its accidental section changes the revision, leaves pages 4–5 on the remaining section, and removes the accidental text. After approval, a teaching search for “blocked drains” returns “Synthetic drain note” with pages 4–5 and does not return a syllabus section that uses the same words. A query with no shared words returns no passages while approved content still exists. A failed search returns an error and the server log contains the database message but not the query. Those synthetic sources are withdrawn afterwards, so the later empty-scope check still passes. A scope with no approved text returns an empty result. A request without a subject does not call the database. After withdrawal, the approved-section list for that scope is empty. Deleting the replacement twice returns deleted and then already_removed. A withdrawn source is refused. A never-approved draft is deleted. A direct delete of a preserved original is still refused. A delete that waits on a held source lock returns `TUTOR_BUSY` and keeps the draft; approving that draft then returns `TUTOR_PROTECTED`. The earlier desk checks still pass: private bytes, reload with a blank page, stale save, approval of the displayed revision, immutable approved text, a correction draft, preview of the approved passage only, withdrawal, and audit without the file text. |
| Unit tests | Tutor knowledge tests plus audit labels — **25/25**. `desk-state.test.ts` covers saved search scope, material type, search results and section removal. |
| Typecheck | `npx tsc --noEmit` — pass |
| Lint | `npx eslint` on the tutor editor, fixture, desk flow, desk state and desk actions — pass |
| Localisation | `npm run i18n:check` — **4301 keys × 3** |
| Build | `npm run build` was not run for this search and section correction. Typecheck and eslint passed. |

The browser check for this correction used the in-memory fixture at `/dev/admin-tutor-sources/edit?filled=1` in French. It is not a database-backed browser check. Switching to Review before saving kept the form values. A blank new section was removed without a dialog. Removing Roots opened the shared dialog; Cancel kept it, and confirming removed it only on the page and showed Unsaved changes. Document still showed the same title and publisher. Cancel on the editor opened Stay (`Rester`) and Discard (`Abandonner`); Stay kept the edit. Search on the draft said the document is not included and that no approved content exists for the saved scope. The failure query showed Search failed and Retry, and Save draft stayed enabled. After save and reload, Roots was gone and Leaves kept Pages 2–3. Approval showed Approved and Back to sources, with no second Approve button and no remove button. Search for “plants food” showed Synthetic plant note, Leaves and Pages 2–3. “zzzzunique” showed no matching approved content. The hosted Next.js server actions were not run against the disposable database because they use the hosted session. The isolated script calls the same search and save functions those actions call after the permission check.

Migrations 053–056 were not edited. No new migration was added.

### What you need to supply or confirm

1. The first real documents, as UTF-8 `.txt` or `.md`, with a `--- page N ---` marker where a page number should be cited. Word and DOCX files are not extracted in this slice. For each file: country, curriculum code, subject, level, language, title, whether it is a syllabus objective list or a teaching explanation, and a provenance sentence. The platform will not download these.
2. Syllabus files and teaching notes as separate sources. A syllabus alone will not be treated as enough to teach.
3. Which country and curriculum pairs the tutor may use. Retrieval does not fall back to Ghana or to the shared question bank.
4. Any level or curriculum beyond the named selectors. The screen offers WASSCE, BECE, SHS and JHS, with human labels. A saved value outside that list still appears, but it is not offered as a new choice.
5. Whether any source language other than English, French or Italian is required.
6. Who should hold `content.publish`. Those people can approve and withdraw tutor sources. `content.edit` can stage files and save drafts. `content.view` can read drafts and originals.
7. Whether looking up approved passages should stay outside the daily AI allowance. This slice does that: `ai_daily_limit` applies when a future tutor call uses a model, not when it only retrieves text.

### Remaining limitations

- Plain text and Markdown only. No Word extraction, and no invented page number.
- The preview is shared-word matching. It is not semantic search and it is not a verified teaching response.
- A correction is a new draft. It cannot be approved while an approved version of that source still exists. Withdraw the approved version first.
- Original bytes are in a locked table, not in a storage bucket. The local database stub has no file payload, so that is the preservation proof.
- Before 055, the list returns at most 100 sources and has no page total. After 055, the library pages 20 sources at a time and one request can ask for at most 100. The preview still reads at most 40 approved sections in one scope.
- No student chat, voice, model call, AI scoring or adaptive learning.

### Next bounded stage

A metered tutor answer that can speak only from `assembleTutorResponse` and must return insufficient evidence when approved support is missing. A matching citation is not a claim that the answer is correct. Still no student chat until that contract is wired.

### Manual publish steps, when you choose to publish

The hosted database already has the original 054. Do not edit that migration and do not apply it again. Apply only:

`supabase/migrations/20261021160000_055_tutor_source_list_pages.sql`

After it commits, these read-only checks should show one list function, the paged result, and the same execute grants as the other desk functions:

```sql
select pg_get_function_identity_arguments(p.oid) as args
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname = 'admin_list_tutor_knowledge';
```

Expect one row: `text, text, uuid, text, text, text, text, text, integer, integer`.

```sql
select
  has_function_privilege('anon', p.oid, 'execute') as anon,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
  has_function_privilege('service_role', p.oid, 'execute') as service_role
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname = 'admin_list_tutor_knowledge';
```

Expect `anon` false, `authenticated` true, `service_role` false.

```sql
select public.admin_list_tutor_knowledge('', '', null, '', '', '', '', '') ? 'total';
```

Expect `true`. Run this call as an admin with `content.view`. It uses the original eight arguments. A second ten-argument function must not be present, or this call would be ambiguous.

```sql
select count(*) from public.tutor_knowledge_originals;
```

Compare that count with the count taken before 055. It must be the same.

Incomplete drafts and deletion are a later migration, `supabase/migrations/20261021180000_056_tutor_incomplete_drafts.sql`. Apply it only after 055. It does not edit 053, 054 or 055. An unfinished draft is stored on the staged file with null scope fields. It is not a tutor source and is not retrieved. Replacing that file keeps the typed metadata, clears the stored sections and sets `extraction_reviewed` to false. The screen then shows the new file's extraction. Saving that extraction sets `extraction_reviewed` to true. `admin_convert_tutor_workspace` checks that reviewed revision, creates the draft, links the file and deletes the workspace in one transaction. A mismatch is `TUTOR_STALE`. An unreviewed extraction is `TUTOR_REVIEW`. There is no public discard function. Permanent deletion is limited to an unlinked staged file or a draft that has never been approved. A source with an approved or withdrawn version is refused with `TUTOR_PROTECTED`. Repeating a delete of a missing row returns `already_removed`.

After 056, a read-only check:

```sql
select column_name, is_nullable
from information_schema.columns
where table_schema = 'public'
  and table_name = 'tutor_knowledge_workspaces'
  and column_name in ('country_code', 'subject_id', 'provenance_label');
```

Expect `YES` for each. A saved incomplete draft must have those columns null, not a guessed country or the word Unknown.

```sql
select p.proname
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('admin_discard_tutor_workspace', 'admin_convert_tutor_workspace');
```

Expect only `admin_convert_tutor_workspace`. `extraction_reviewed` on `tutor_knowledge_workspaces` is false after a file replacement and true after the extracted text is saved.

### Shared interaction feedback

Navigation between pages shows a thin indeterminate bar at the top until the new route is ready. It is not a percentage and it does not finish on a timer. A button that submits a change shows a spinner and pending words such as Saving, Uploading or Deleting, and ignores a second click or keyboard submit while that request is running. Filters keep the current rows and say Updating until the latest response arrives. A known validation problem is shown beside the field. A network or server failure uses the existing error banner and keeps what was typed. Success text appears only after the server confirms the write. The objective-answer queue keeps its own small save status.

Stop for review.

