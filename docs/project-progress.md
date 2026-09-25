# Project progress notes

Last updated: 2026-09-25

## Database / migrations

- **Migrations 009–012 were manually applied** on the remote project (content summaries, hardening, grant repair, objective practice).
- **Migration 013 (student avatars)** is prepared locally only — **do not apply remotely** until explicitly requested. Column grants / Storage ownership were verified in isolated Postgres (`scripts/local-013-grants-verify`, 30/30).
- **Migration 014 (student support tickets)** was **manually applied** on the remote project. Student create + reply were user-confirmed against live data. Students create/reply only via `student_create_support_ticket` / `student_reply_to_support_ticket` (UID rate limits, idempotency, closed/reopen rules, internal notes hidden). Isolated verify: `scripts/local-014-support-verify` — **52/52 PASS**.
- **Migration 015 (admin support inbox)** was **manually applied** on the remote project. User-confirmed: public admin replies visible to students; internal notes remain private; ticket workflow works. Isolated verify: `scripts/local-015-admin-support-verify` — **40/40 PASS**.
- **Migration 016 (student ticket reads / unread)** is prepared locally only — **do not apply remotely** until explicitly requested. Read boundary is **specific public staff reply IDs** in `support_ticket_reply_reads` (not timestamps). Unread = tickets with ≥1 public staff reply ID not yet recorded for that student. Isolated verify: `scripts/local-016-ticket-reads-verify` — **40/40 PASS**.
- **Migration history reconciliation remains outstanding** — confirm `supabase_migrations.schema_migrations` versions match the applied objects before further remote applies. Do not hand-insert history rows.
- **Objective practice (011) passed isolated database tests** (`scripts/local-011-verify/run.mjs`, 27/27). Live Supabase was not used for that harness.

## Content / live practice

- The client has **not supplied questions yet**. Content entry and **live practice verification are deferred** until those documents arrive.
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
| Student Help centre + tickets (split) | **Implemented locally** — FAQ at `/student/help`; tickets at `/student/help/tickets`; unread requires migration 016 |
| Admin support inbox / staff replies UI | **Delivered locally** — migration 015 applied remotely; inbox polish in app |
| Theory practice, mocks, payments, AI | Out of scope for current stage |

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
