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
