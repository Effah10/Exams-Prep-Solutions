# Project progress notes

Last updated: 2026-10-10

## UI standard for browsing filters

Recorded 2026-10-10. Browsing filters apply automatically, use the shared controls, keep filter and page state in the URL, and update only the relevant results. They must not show the full-screen branded loader or remount the shell. Long metric explanations belong in an accessible disclosure that starts closed. New pages follow the existing tokens and the accepted dashboard, Exams and Mock screens. Edit forms still use an explicit Save action. The same rule is in `docs/codex-handover.md`.

## Deferred: student deletion blocked by an audit-log reference

Recorded 2026-10-10. Not investigated and not fixed in the progress work.

Peter Jackson (`pejay2474@gmail.com`, student `472cc400-9a6f-4d0d-ad9e-d7b3e16150dc`) stays inactive. A local `npm run dev` session on port 3000, using `.env.local`, called `deleteStudentAction` for that student. The action stopped with `STUDENT_DELETE_BLOCKED admin_audit_logs` and code `P0001`. The dialog showed that same text. That exception is raised by `admin_prepare_student_deletion` in migration 040, so the database this local app called has that function. Nothing in this note shows a `supabase_migrations.schema_migrations` row for 040, a Vercel production deploy of this build, or a completed deletion. Keep the audit records. Do not change the deletion flow and do not rerun 040 for this item.

## Question papers and document import (2026-09-29): review plus prototype, nothing live

| Item | State |
| --- | --- |
| Sample inspection (WASSCE 2022 Social Studies Paper 1) | **Completed.** `docs/question-import/wassce-2022-sample-inspection.md`: 50 objective questions with 4 options each and one bold option each. Question 28 has Roman-numeral statements. Question 40 has no explanation. The explanation under Question 41 appears to belong to Question 40 (flagged, not moved). |
| DOCX extraction prototype | **Completed, local only.** `src/lib/import/docx` plus `scripts/local-docx-extract` (output git-ignored). 11 synthetic tests. On the sample: 50 items, 48 needing confirmation, 2 needing attention, 0 blocked. No dependency, route, storage or database use. |
| Theory extraction foundation | **Completed as a local prototype only (2026-10-10).** Reuses the validated DOCX reader, separates Objective/Theory ranges, preserves nested parts and suggested answers, and leaves production Import Centre actions objective-only. Real local results: 2022 = 10 theory questions/24 part nodes/22 answer associations; 2025 = 50 objective plus 10 theory/14 part nodes/19 answer associations. The 2025 individual/nation discrepancy is flagged, not changed. No migration or screen. |
| Architecture and compatibility proposal | **Completed (proposal).** `docs/question-import/architecture-proposal.md` |
| Optional topics, Unclassified difficulty, publication timestamps | **Phase 1 done locally, not applied live.** Migration `20260929120000_020_optional_topics_difficulty_publication.sql` (needs 011, 018 and 019 first). Runbook: `docs/020-optional-topics-runbook.md`. Isolated embedded Postgres: new harness 65/65, practice 47/47 (also with `--skip-018`), 018 harness 141/141. `npm test`, `tsc`, lint, `i18n:check` and the build pass. Browser checks ran on development fixtures only. Not yet run against Supabase. |
| Exam papers and membership | **021 is applied. The simpler admin workflow is local only.** Migration `20260930120000_022_simplify_exam_papers.sql` and `docs/022-simplify-exam-papers-runbook.md`. Questions remain master records. Do not edit or rerun 021. |
| Import Centre (upload, staging, review, save drafts) | Planned: Phase 3 |
| Student Past Papers / Mock exams | Planned: Phases 4 and 5 |

- **Plan and decision log:** `docs/question-import/implementation-plan.md`.
- **Confirmed by the owner (2026-09-29):**
  - bold options are the answers, with bulk confirmation for structurally valid items only;
  - Questions 40 (Arbitration) and 41 (Allegiance) get approved answers and explanations, entered as review corrections with no parser special cases;
  - the session stays unspecified (optional, never inferred), and the country is Ghana (origin only);
  - 60 minutes applies to this paper's timed Past Paper mode only;
  - "Answer all 50 questions." is the instruction, with an expected count of 50;
  - existing difficulties stay unreviewed, and existing publication dates stay unknown.
- **Confirmed delivery behavior:** individually eligible published questions may appear in general practice even when their paper is incomplete. Practice retains optional immediate checking and locking; future timed Past Papers and Mock Exams hide all correctness data until final submission, enforce timers on the server and preserve started-attempt snapshots.
- **Still open:** the source file retention period.
- **Next manual action:** apply only `supabase/migrations/20260930120000_022_simplify_exam_papers.sql` in the Supabase SQL Editor, using `docs/022-simplify-exam-papers-runbook.md`. Do not rerun 021. Do not use `db push` while migration history remains unreconciled.
- **Source handling:** client documents and extracted text are kept out of the repository.
- **Phase 2 screenshots:** `docs/screenshots/phase2-exam-papers-list-desktop.png`, `phase2-exam-paper-detail-desktop.png`, `phase2-exam-paper-detail-mobile-dark.png` and `phase2-practice-navigation-desktop.png`.

## Database / migrations

- **018 rollout (2026-09-27):**
  - **Database:** 018 was committed on `poykjcgbbjgbvzacyemm` by the owner using `docs/deploy/018-deploy-poykjcgbbjgbvzacyemm.sql`. The bootstrap made `tabtechsystems@gmail.com` (`38e7ed75-a6d3-4123-bc54-24d087bdd60d`) the super admin: active, live, one bootstrap audit row.
  - **Migration history:** not yet recorded. Run `npx supabase migration repair --status applied 20260927140000` from a machine with the database password, then check it with `select version, name from supabase_migrations.schema_migrations where version = '20260927140000';`. Versions 007–017 also have no history rows, and they stay unrecorded until each is verified individually.
  - **App:** `feature/admin-018-team-permissions` was merged into `main` (`ab2c6ba`). Vercel deployed it to Production at <https://exams-prep-solutions.vercel.app>. Before the merge: 175 unit tests pass (2 skipped), i18n check, `tsc` and production build all pass.
  - **Anonymous live checks:**
    - The shipped bundle targets Supabase `poykjcgbbjgbvzacyemm`.
    - Admin and student routes redirect to their sign-in pages.
    - The anon key is refused (`42501`) on the admin RPCs, the admin tables, profiles and support tickets. The student pin and unread-count RPCs exist and refuse anonymous callers.
    - `/dev/*` pages render the not-found page without fixture data, but with HTTP 200 (pre-existing).
    - Production invitations are disabled in code (`invitationDeliveryMode()` returns `none`), and payments remain presentation-only.
  - **Still to verify by signing in:** admin login, dashboard, Team & permissions and support; student login, subject pins and support notifications.

- **Admin sign-in routing fix (2026-09-27):**
  - **Cause:** there was no `/admin` page, and the post-login redirect accepted any `/admin…` path. A signed-out visit to `/admin` therefore came back from sign-in as `next=/admin`, which hit the global not-found page ("Back to home").
  - **`/admin`:** now a server-protected entry point that redirects to `/admin/dashboard`.
  - **Post-login destinations:** `resolveAdminLanding` (`src/lib/admin/landing.ts`) keeps `next` only when it is a real admin page this account may open, read from the live `admin_current_access` membership. Anything else lands on the dashboard. This covers external, student, auth and unknown paths, bare `/admin`, and suspended or unconfigured accounts.
  - **Unknown admin URLs:** these render an admin-shell not-found page with "Return to dashboard".
  - **Sidebar and drawer:** the "Back to website" link is removed.
  - **Admin sign-out:** returns to `/admin/login`.
  - **Header offset:** the fixed admin top bar now sets `scroll-padding-top`, so route-change scrolling no longer hides page titles under it.

- **Remote state correction (2026-09-27, read-only API inventory of `poykjcgbbjgbvzacyemm`):** the 013, 016 and 017 schema **is present** on the live project (`profiles.avatar_path`, private `student-avatars` bucket with 5 MB / webp limits, `support_ticket_reply_reads` and its three RPCs, `student_subject_pins` and its four RPCs). Earlier notes below calling them "local only" or "not applied" are superseded; they were applied manually, like 009–012, 014 and 015. Whether migration history rows exist, and the exact policies, are confirmed only by `docs/verification/018-remote-preflight.sql` (run in the SQL Editor). No 018 object exists remotely. An unrecorded `public.rls_auto_enable()` function also exists (query Q6).
- **Preflight results (owner-run, 2026-09-27):** history is recorded only through 006; versions 007–018 have no history rows. All 35 object checks passed, and no `is_admin()` policy would survive 018. `rls_auto_enable` is Supabase's `ensure_rls` event trigger function (auto-enables RLS on new public tables) and is compatible with 018. There is exactly one active admin, `tabtechsystems@gmail.com`, selected as the TabTech super admin. The deployment file is `docs/deploy/018-deploy-poykjcgbbjgbvzacyemm.sql`. **Real Supabase replay passed** in isolated CI ([run 36340506790](https://github.com/Effah10/Exams-Prep-Solutions/actions/runs/36340506790)): deployment-file rehearsal 3/3 as the non-superuser `postgres` role, and harness 141/141. A plain `supabase db reset` fails at 013 on a fresh stack (the Storage ordering described in the runbook). The live project is unaffected; fixing it is an open owner decision.
- **Migrations 009–012 were manually applied** on the remote project (content summaries, hardening, grant repair, objective practice).
- **Migration 013 (student avatars)** is prepared locally only — **do not apply remotely** until explicitly requested. Column grants / Storage ownership were verified in isolated Postgres (`scripts/local-013-grants-verify`, 30/30).
- **Migration 014 (student support tickets)** was **manually applied** on the remote project. Student create + reply were user-confirmed against live data. Students create/reply only via `student_create_support_ticket` / `student_reply_to_support_ticket` (UID rate limits, idempotency, closed/reopen rules, internal notes hidden). Isolated verify: `scripts/local-014-support-verify` — **52/52 PASS**.
- **Migration 015 (admin support inbox)** was **manually applied** on the remote project. User-confirmed: public admin replies visible to students; internal notes remain private; ticket workflow works. Isolated verify: `scripts/local-015-admin-support-verify` — **40/40 PASS**.
- **Migration 016 (student ticket reads / unread)** is prepared locally only — **do not apply remotely** until explicitly requested. Read boundary is **specific public staff reply IDs** in `support_ticket_reply_reads` (not timestamps). Unread = tickets with ≥1 public staff reply ID not yet recorded for that student. Isolated verify: `scripts/local-016-ticket-reads-verify` — **40/40 PASS**.
- **Migration 017 (student subject pins)** is prepared locally only — **do not apply remotely** until explicitly requested. `student_subject_pins` stores up to six Ghana WASSCE catalogue slugs per account (own-row RLS; pin/unpin/list RPCs; invalid slugs and a seventh pin rejected). Isolated verify: `scripts/local-017-pins-verify` — **11/11 PASS**. Soft-fail in the app if the remote objects are not yet present.
- **Migration 018 (admin team & permissions)** is prepared locally only. **Remote application is on hold**; do not apply it until the account mapping is approved. It is breaking by design: `is_admin()` then requires a live membership (for team sub admins, an active manager too), so existing admins must be mapped explicitly in the same transaction. Follow `docs/admin-018-runbook.md` (SQL Editor, one transaction, database before app).
  - Isolated harness (embedded Postgres, migrations replayed unchanged): `scripts/local-018-admin-team-verify`, **141/141 PASS** (`docs/verification/018-admin-harness-embedded.txt`).
  - A real `supabase db reset --local` replay has **not** been run: no Docker or Supabase CLI on the dev machine. The commands are in `docs/admin-team-permissions.md` section 6.
- **Replay blockers fixed (2026-09-27):**
  - `.gitignore` merge conflict resolved.
  - Uncommitted junk lines at the end of `20260913120000_enums_and_helpers.sql` removed. The file matches the committed and applied version byte for byte.
  - The harness no longer rewrites migration content.
- **Migration history reconciliation remains outstanding** — confirm `supabase_migrations.schema_migrations` versions match the applied objects before further remote applies. Do not hand-insert history rows.
- **Objective practice (011) passed isolated database tests** (`scripts/local-011-verify/run.mjs`, 27/27). Live Supabase was not used for that harness.

## Content / live practice

- The client has supplied **one sample paper** (WASSCE 2022 Social Studies Paper 1), used only locally for import design. No client questions are in the live bank yet, and **live practice verification is deferred** until content is entered or imported.
- **Live practice verification remains pending** published content **and** an authorised test entitlement (trial/active subscription row).
- **Keep synthetic questions confined to development fixtures** (`/dev/student-practice`, fixture banks). Do not publish placeholder questions or bypass subscription / entitlement checks.

## Student product status (selected)

| Area | Status |
| --- | --- |
| Shared Ghana catalogue / subjects | Delivered |
| Untimed objective practice (UI + RPCs) | Delivered; live verify deferred |
| Student Profile & Settings (tabs, theme/locale) | Delivered |
| Profile photo editor (dialog, crop, sync) | Delivered / repaired |
| Student portal navigation performance | Repaired — see `docs/student-navigation-performance.md` |
| Student mobile bottom navigation (Phase 1) | **Delivered** — Home / Subjects / Help / Profile under 1024px; desktop sidebar unchanged |
| Student mobile usability remediation (Phase 1B) | **Delivered** — compact shell/dashboard/subjects/settings/help/tour; desktop preserved |
| Student mobile polish (final) | **Delivered** — subject cards, short summary labels, compact empty activity, compact top-bar prefs |
| Student guided tour theme | **Delivered** — welcome + spotlight inherit shell light/dark tokens |
| Student dashboard personalisation (Phase 2) | **Delivered locally** — pinned subjects (needs 017), contextual study CTA, compact access summary; no payments |
| Student plans & upgrade journey (Phase 3) | **Delivered locally** — Plans + checkout review; shared plan content; payments gated off |
| Student Help centre + tickets (split) | **Implemented locally** — FAQ at `/student/help`; tickets at `/student/help/tickets`; unread requires migration 016 |
| Admin support inbox / staff replies UI | **Delivered locally** — migration 015 applied remotely; inbox polish in app |
| Admin foundation (shell, dashboard, Team & permissions) | **Delivered locally** — needs migration 018 plus bootstrap; invitation email delivery not yet wired for production |
| Question document import (Import Centre) | **Planned.** Extraction prototype only; see the section at the top |
| Past papers, mock exams | **Planned** (Phases 4 and 5 of the import plan) |
| Theory practice, payments, AI | Out of scope for current stage |

## Admin foundation — shell, dashboard, Team & permissions (2026-09-27)

- **Shell:** grouped sidebar (Overview / Learning content / People & access / Operations / System; only implemented and permitted destinations), compact top bar with breadcrumbs, theme toggle (`EPS_ADMIN_THEME` cookie), language switcher and an account menu showing level and team. On mobile, an accessible drawer (focus trap, Escape, focus return, scrollable menu, reachable sign-out). Existing admin pages inherit the navy/green tokens and dark mode through scoped variable overrides.
- **Dashboard:** permission-aware `admin_dashboard_summary` RPC. Registered students, paid subscriptions (trials shown separately), published questions (with drafts), tickets awaiting a staff reply, Needs attention, Shortcuts, Content overview and Recent admin activity. Blocks are omitted server-side when not permitted. Error and empty states are distinct. No invented figures.
- **Team & permissions:** `/admin/team` with search and filters, level, team/manager, status (active, suspended, invited), permission summary; invite sheet and permission editor (presets, groups, dependency handling, reasons for unavailable permissions, delegable toggles for client admins, unsaved-change guard); suspend/restore; revoke invitations. `/admin/invite` handles acceptance (fragment token, own password). `/admin/audit` shows scoped history.
- **Enforcement:** existing content and support pages and actions now check specific permissions. Content status toggles only audit when a row actually changed. The old flat `admin-sidebar.tsx`, which linked to routes that don't exist, was removed.
- See `docs/admin-team-permissions.md` for the matrix, enforcement map, bootstrap, verification and screenshots.
- **Release-readiness pass (2026-09-27):**
  - `is_admin()` now also fails closed when a team sub admin's manager is suspended, proven across every legacy RPC, RLS and direct-write path.
  - Support-only staff no longer read whole student profile rows. `admin_support_students()` returns only the support fields, with phone requiring `students.view`.
  - Invitation acceptance is bound to the account the flow created (`app_metadata.admin_invitation_id`). Retries after a failure resume on that account; cleanup never touches unrelated accounts.
  - Production shows invitations as unavailable (button disabled, one-line explanation).
  - `create-initial-admin.mjs` refuses to convert existing student accounts.
  - Deferred UI work (no redesign): level change in the Team editor and team renaming.

## Student plans & upgrade journey — Phase 3 (2026-09-26, final refinement 2026-09-27)

- **Shared plan content:** `src/lib/billing/plans.ts` is the single source for public `/pricing`, student Plans and checkout: Weekly GHS 30.00 (7-day access, AI 10, retakes 2), Monthly GHS 100.00 (one month, AI 20, retakes 5), Yearly GHS 1,150.00 (one year, AI 40, retakes 12). `PLAN_SHARED_BENEFITS` defines the five shared benefits (subject/topic practice, objective & theory questions, explanations & model answers, timed mock exams, progress review), followed by each plan's AI and retake allowances. Descriptions live in `public.pricing.plans.*` (EN/FR/IT). **No conflicts** were found between the supplied values and the seed (`supabase/migrations/20260913120300_seed_reference_data.sql`).
- **Saving:** `planSaving()` calculates the Yearly saving from shared prices (12 × 100 − 1,150 = GHS 50.00); nothing hard-coded.
- **Recommended:** Monthly (`featured: true`) shows “Recommended” on both public pricing and student Plans. No “Most popular”, urgency, fabricated popularity or discounts.
- **Current plan:** Badge/CTA “Current plan” only when entitlement `planSlug` matches.
- **Checkout (`/student/plans/review?plan=<slug>`):** “Review your order” with Back to plans; desktop two columns (account + payment method | selected plan + order summary, sticky); mobile order plan → account → payment → total/action. Selected plan card (icon, name, duration, price, saving, benefits disclosure, Change plan), account name/email (with a lookup error state), Card / Mobile Money tiles (presentation only — no card fields, nothing submitted), order summary with total, notice “Payments are not available yet.”, a genuinely disabled “Pay GHS [amount]” button and a support link. Price always comes from config; only the plan slug is read from the URL and invalid slugs show a recovery state.
- **Payment gate:** `CHECKOUT_ENABLED = false` / `isCheckoutEnabled()` in `plans.ts`. No payment route, server action, order, payment session, subscription or entitlement is created; `src/lib/payments/provider.ts` is an interface only, so direct requests have nothing to reach.
- **Dashboard:** Explore plans access card unchanged in this refinement.
- **Fixtures:** `/dev/student-plans`, `?view=review&plan=weekly|monthly|yearly`, `&account=error`, `?access=active|expired|error|none`.
- **Remaining payment activation requirements:** Paystack provider implementation; a server-side initialise route/action behind `CHECKOUT_ENABLED` that re-resolves price from config; webhook signature verification and transaction verification; orders/payments, subscription and entitlement records (with idempotency); confirmed renewal/billing terms (`billingRenewalTermsConfirmed: false`); terms and privacy pages (none exist yet, so none are linked); confirm with Paystack which card / Mobile Money networks are enabled — the tiles currently show simple placeholder marks for Visa, Mastercard, MTN, Telecel and AirtelTigo (`payment-brand-logos.tsx`), which should be swapped for official brand assets. Taxes, fees, promo codes, refunds and auto-renewal are intentionally not presented.
- **Not yet delivered (sold as plan benefits but not operational):** AI explanations, timed mock exams, theory practice and quota enforcement for AI/retakes. The UI makes no claim that these are live beyond the plan descriptions.
- **Checks:** i18n (1586 keys × 3 locales), billing unit tests (7/7), TypeScript, ESLint, production build; scripted checks for all three plans, refresh, change plan, invalid plans, account error, keyboard method switch and disclosure, URL price ignored, no overflow at 1440/768/390/360 and 125 % text, pay button clear of bottom nav. Screenshots in `docs/screenshots/`: `phase3-plans-desktop.png`, `phase3-plans-desktop-current.png`, `phase3-plans-tablet-768.png`, `phase3-plans-mobile-390.png`, `phase3-plans-mobile-360.png`, `phase3-checkout-desktop.png`, `phase3-checkout-desktop-dark.png`, `phase3-checkout-account-error.png`, `phase3-checkout-tablet-768.png`, `phase3-checkout-mobile-390.png`, `phase3-checkout-mobile-390-end.png`, `phase3-checkout-mobile-360.png`, `phase3-checkout-mobile-360-end.png`, `phase3-checkout-mobile-390-enlarged.png`, `phase3-review-invalid-desktop.png`, `phase3-public-pricing-desktop.png`, `phase3-dashboard-access-desktop.png`.

## Student dashboard personalisation — Phase 2 (2026-09-25)

- **My subjects:** Pin/unpin up to six catalogue subjects (stable Ghana WASSCE slugs, including catalogue-only). Accessible pin control on catalogue rows and subject detail (no button nested in the linked card). Dashboard shows pinned subjects or the existing four core suggestions with a short pin hint — never auto-pins. “Manage subjects” links to the catalogue.
- **Persistence:** Migration 017 `student_subject_pins` + RPCs; optimistic UI with rollback; duplicate pins idempotent; server enforces max 6 and slug allowlist.
- **Root cause of live “Could not save your pin” (2026-09-25 fix):** Migration **017 is not applied** on the connected remote database, so PostgREST returns missing-function (`PGRST202` / schema cache) for `student_pin_subject`. That is **not** an RLS/permission misconfiguration. Next step: review and manually apply `supabase/migrations/20260925180000_017_student_subject_pins.sql` when authorised — do not bypass RLS. App now maps missing schema to an explicit **unavailable** student message and logs `source=student-pins` diagnostics (no tokens).
- **Layout fix:** Pin controls were siblings that squeezed grid cards when the error text expanded. Restored approved desktop cards (icon/badge/title/focus/availability + “View subject” footer) with the pin in the footer opposite the CTA; one grid item per subject. Mobile keeps compact rows with a reserved trailing pin slot.
- **Study CTA:** Resumable attempt → Continue practice with subject name; otherwise Explore / Choose your subjects. No Start practice for subjects without published objectives. Entitlement / expired access handling preserved; query failures are not treated as empty.
- **Access summary:** Compact secondary block from real subscription/entitlement data — plan name and expiry only when authoritative; distinguishes no access vs lookup failure; no Free/trial invention; no Manage subscription / checkout (Phase 3).
- **Shell preserved:** Greeting → study action → unread support notice → learning metrics → My subjects / suggestions → recent activity → secondary account/support. Desktop/mobile layouts, bottom nav, design tokens, tour targets, theme support retained.
- **Fixtures:** `/dev/student-dashboard?pins=1&access=active|error&resume=1`; `/dev/student-subjects?pins=1`; `/dev/student-subjects?notice=unavailable` (status banner).
- **Verification:** Isolated DB `scripts/local-017-pins-verify` — **11/11 PASS**. Live pin→dashboard persistence remains **unverified** until 017 is applied remotely. Unit: subject-pins + dashboard-data. `i18n:check`, TypeScript, ESLint on touched paths, production build. Screenshots: `docs/screenshots/phase2-dashboard-*.png`, `phase2-subjects-*.png`, `phase2-fix-subjects-desktop.png`, `phase2-fix-subjects-desktop-pins.png`, `phase2-fix-subjects-desktop-error.png`, `phase2-fix-subjects-mobile-390.png`.
- **Not in this phase:** Premium plans, checkout, admin redesign, AI. Migration 017 left **unapplied** remotely.

## Student guided tour theme consistency (2026-09-25)

- **Cause:** Welcome + spotlight overlays rendered as siblings of `.shell`, so `--student-*` tokens never inherited (white fallbacks). Dark-mode CSS also targeted `:global(.shell[…])`, which does not match the hashed CSS-module shell class.
- **Fix:** `StudentOnboardingOverlays` renders inside the themed shell; tour CSS uses shell tokens + `[data-student-shell][data-theme="dark"]` overrides for titles, primary buttons, progress, backdrop and spotlight.
- **Behaviour preserved:** layout, spotlight measure, keyboard/focus, reduced motion, dismiss/complete persistence. Theme flip updates an open tour immediately via inherited tokens (no restart).
- **Screenshots:** `docs/screenshots/tour-welcome-mobile-light.png`, `tour-welcome-mobile-dark.png`, `tour-welcome-desktop-light.png`, `tour-welcome-desktop-dark.png`, `tour-step-mobile-light.png`, `tour-step-mobile-dark.png`, `tour-step-desktop-light.png`, `tour-step-desktop-dark.png`, `tour-theme-switch-while-open.png`.
- **Checks:** production `next build`; fixture screenshots via `next start` + `EPS_ALLOW_DEV_FIXTURES=1`.
- **No database migration.**

## Student mobile polish — final pass (2026-09-25)

- **Dashboard subject shortcuts:** 2-column grid; icon + Core badge on a top row; full subject name below (wraps); dashboard-only focus blurbs removed; each card remains one link.
- **Learning summary:** compact 3-up metrics with short labels (Sessions / Answered / Avg. score — FR/IT equivalents); full labels on desktop; initial-state hint once under the row; stacks under ~360px / enlarged text.
- **Recent activity:** compact empty-state icon + copy; no fixed height on populated list.
- **Mobile shell:** shared `StudentTopbar` on every student route — theme, language and tutorial stay in the top bar with compact phone sizing; account menu is settings + sign out. Desktop top-bar prefs unchanged.
- **Unchanged:** Subjects catalogue rows/search/filters; main dashboard study action card.
- **Screenshots:** `docs/screenshots/polish-dashboard-mobile-360.png`, `polish-dashboard-mobile-390.png`, `polish-dashboard-mobile-390-subjects.png`, `polish-subjects-mobile-390.png`, `polish-dashboard-mobile-390-fr.png`, `polish-dashboard-mobile-390-it.png`, `polish-dashboard-mobile-390-enlarged.png`, `polish-dashboard-desktop.png` (production `next start` + `EPS_ALLOW_DEV_FIXTURES=1`, no Next.js “N”).
- **Checks:** `i18n:check` 1507×3; production `next build` OK.
- **No database migration.**

## Student mobile usability — Phase 1B (2026-09-25)

- **Cause fixes:** Subjects search no longer uses column `flex-grow` (that inflated the empty field). Dashboard study action stacks icon+copy above a full-width CTA under 640px.
- **Shell:** Phones use simplified top bar (title + account); theme, language and tutorial sit in the account menu (see final polish). Desktop top-bar prefs unchanged.
- **Dashboard:** Compact 3-up summary on phones; 2-column subject shortcuts; syllabus note in a disclosure; removed redundant “View subject” text on whole-card links.
- **Subjects catalogue:** Single-line ~44–48px search, horizontally scrollable filters, compact whole-row links with chevron; focus blurbs stay on detail pages.
- **Settings / Help:** Compact horizontal profile overview on phones; side-by-side theme tiles; empty tickets demote Contact support to a text link (nav keeps New ticket); filter chips scroll horizontally.
- **Tour:** Sans-serif titles; sheet clears bottom nav; spotlight caps oversized sections; theme/language target resolves to a visible control on phones.
- **Conventions:** `docs/architecture/conventions.md` — Student portal mobile layout.
- **Screenshots (fixture):** `docs/screenshots/phase1b-dashboard-mobile-390.png`, `phase1b-subjects-mobile-390.png`, `phase1b-settings-mobile-390.png`, `phase1b-tour-mobile-390.png`, `phase1b-desktop-compare.png`.
- **Checks:** i18n 1502×3, unit tests, TypeScript, ESLint on touched paths. Soft keyboard on a physical phone was not available in this session — report that limitation if re-verifying.
- **No database migration** for Phase 1B. Phase 2 personalisation is delivered separately (see above).

## Student mobile bottom navigation — Phase 1 (2026-09-25)

- **Destinations:** Home → `/student/dashboard`, Subjects → `/student/subjects`, Help → `/student/help`, Profile → `/student/settings`. Nested routes (ticket conversations, subject detail) keep the matching tab active.
- **Shell:** Desktop sidebar unchanged (≥1024px). Phones/tablets use the bottom bar; the hamburger drawer is removed from the top bar so primary nav is not duplicated. Theme, language, tutorial, profile menu (settings + logout) stay in the top bar.
- **Unread:** Help badge reuses `StudentSupportUnreadProvider` / existing count — no extra polling. Accessible unread label via `helpNavUnreadAria`.
- **Chrome:** Safe-area padding on the bar and main content. Bar hides while the soft keyboard is open and during focused practice sessions (`/student/practice/[attemptId]`…). z-index below dialogs/tour overlays.
- **Tour / performance:** No new `data-tour` targets on the bottom bar (dashboard Help target unchanged). Soft navigation + prefetch preserved.
- **i18n:** EN/FR/IT (`student.nav.home` / `profile`). Unit: bottom-nav matching + hide rules.
- **Screenshots (fixture):** `docs/screenshots/student-bottom-nav-mobile-360.png`, `student-bottom-nav-mobile-390.png`, `student-bottom-nav-tablet-768.png`, `student-bottom-nav-desktop-compare.png`.
- **No database migration** for this phase.

## Student Help & tickets + unread replies (2026-09-25)

- **Routes:** `/student/help` (FAQ only), `/student/help/tickets` (list), `/student/help/new`, `/student/help/tickets/[id]`. Shared top nav: Help centre · My tickets (unread badge) · New ticket.
- **Unread definition (everywhere):** count of **tickets** with ≥1 public staff reply ID not yet recorded in `support_ticket_reply_reads`. Internal notes, student replies, and ticket metadata/`updated_at` never create unread activity.
- **Read tracking:** `support_ticket_reply_reads` + `student_mark_support_ticket_read(p_ticket_id, p_reply_ids)`. Only IDs that are own-ticket public staff replies are accepted; cross-account / internal / foreign IDs are ignored. Idempotent `ON CONFLICT DO NOTHING`. Mark-read runs only from a client effect after the conversation is painted and the tab is visible (never RSC / prefetch / hidden tab). Viewing does not bump `support_tickets.updated_at`.
- **Activity batch:** `student_support_ticket_activity` rejects >50 ticket IDs. Partial index on public staff replies supports unread existence checks.
- **Surfaces:** sidebar Help badge (expanded count / collapsed dot), dashboard notice (“Support has replied to N of your tickets” → View replies), ticket list “New reply” + Unread filter + public preview/time.
- **Refresh:** single shell poller via `/api/student/support-unread` (navigation, focus, visibility-aware backoff). No per-component polling; internal note content never sent to student clients.
- **Conversation UX:** compact header, navy student / green support bubbles preserved, “New replies” divider + jump to latest, sticky composer, closed-ticket notice with New ticket link.
- **Verification (local):**
  - Isolated DB: `scripts/local-016-ticket-reads-verify` — **40/40 PASS** (identical timestamps, reply during mark, delayed commit, duplicate mark, cross-account / internal-note IDs, batch cap).
  - Unit: `ticket.test.ts` + `admin-ticket.test.ts` (14 pass).
  - App: `i18n:check` (1496 keys × 3), TypeScript, ESLint on touched paths, production build.
  - Fixture UI: `/dev/student-dashboard` (notice + sidebar badge), `/dev/student-help?view=tickets`, `/dev/admin-support?view=ticket`.
  - **Local vs live:** unread/read-tracking needs remote **016**. 014/015 live protections (public replies visible, internals private) are preserved and must not regress. Do not automate replies to existing live tickets.
- **Screenshots (fixture):** `docs/screenshots/student-support-dashboard-notice.png`, `student-tickets-unread-list.png`, `admin-support-conversation-polish.png`.

## Admin support inbox (2026-09-25)

- **Routes:** `/admin/support` (inbox), `/admin/support/tickets/[id]` (conversation). Sidebar Support item enabled.
- **Polish (shell unchanged):** compact heading + filter toolbar; clearer list hierarchy / mobile cards; conversation main column + narrower student/controls column; public vs internal composer modes; explicit closed-ticket reopen.
- **Security:** unchanged from 015 — `requireAdmin`, RPC `is_admin()`, revoked direct writes, internal notes hidden from students, audit without message bodies.
- **Live:** migration 015 applied; continue careful manual checks on consented fixtures only.

## Profile photo editor (2026-09-23 / follow-ups)

- Solid crop dialog, pan positioning (no zoom), larger crop circle, blurred photo preview lightbox on avatar click, Change → Update photo when a photo exists, redesigned Remove control.
- **Security:** unchanged — private bucket, owner checks, Sharp WebP re-encode.
- Live save/remove still needs authorised account + migration 013.

## Navigation performance (2026-09-23)

- Soft-nav keeps shell; no full-screen branded loader. Details: `docs/student-navigation-performance.md`.

## Typography

- Root layout uses self-hosted `geist` package (`GeistSans` / `GeistMono`) via `next/font/local` — no Google Fonts download at build/dev time.

## Must not change

- RLS, role/`is_active` protections, and entitlement gates stay in force.
- Changing `profiles.country_code` must not filter the shared Ghana-based catalogue.
- Never share cached private profile, entitlement, attempt, signed-avatar, or support-ticket data across users.
- Do not edit applied migrations 014 or 015; prepare further schema as new numbered migrations only.
