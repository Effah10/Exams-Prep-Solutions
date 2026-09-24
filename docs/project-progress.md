# Project progress notes

Last updated: 2026-09-24

## Database / migrations

- **Migrations 009–012 were manually applied** on the remote project (content summaries, hardening, grant repair, objective practice).
- **Migration 013 (student avatars)** is prepared locally only — **do not apply remotely** until explicitly requested. Column grants / Storage ownership were verified in isolated Postgres (`scripts/local-013-grants-verify`, 30/30).
- **Migration 014 (student support tickets)** is prepared locally only — **do not apply remotely** until explicitly requested. Students create/reply only via `student_create_support_ticket` / `student_reply_to_support_ticket`: ownership, `is_active_student()`, closed guard, UID rate limits (5 create / 20 reply per hour), status reopen, and strict reply idempotency (`client_submission_id` + ticket + author + non-admin/non-internal, recheck after ticket lock; cross-ticket submission reuse rejected). Historical subject/description text is **not** padded — new length rules live in the RPCs only. `pgcrypto` is installed in `extensions`; RPCs call `extensions.digest` / `extensions.gen_random_bytes`. UI unchanged. Isolated verify: `scripts/local-014-support-verify`.
- **Migration history reconciliation remains outstanding** — confirm `supabase_migrations.schema_migrations` versions match the applied objects before further remote applies. Do not hand-insert history rows.
- **Objective practice (011) passed isolated database tests** (`scripts/local-011-verify/run.mjs`, 27/27). Live Supabase was not used for that harness.

## Content / live practice

- The client has **not supplied questions yet**. Content entry and **live practice verification are deferred** until those documents arrive.
- **Live practice verification remains pending** published content **and** an authorised test entitlement (trial/active subscription row).
- **Keep synthetic questions confined to development fixtures** (`/dev/student-practice`, fixture banks). Do **not** publish placeholder questions or bypass subscription / entitlement checks.

## Student product status (selected)

| Area | Status |
| --- | --- |
| Shared Ghana catalogue / subjects | Delivered |
| Untimed objective practice (UI + RPCs) | Delivered; live verify deferred |
| Student Profile & Settings (tabs, theme/locale) | Delivered |
| Profile photo editor (dialog, crop, sync) | Delivered / repaired |
| Student portal navigation performance | Repaired — see `docs/student-navigation-performance.md` |
| Student Help & Support centre + tickets | **Delivered (student stage)** — see notes below |
| Admin support inbox / staff replies UI | **Not started** — next stage |
| Theory practice, mocks, payments, AI | Out of scope for current stage |

## Student Help & Support centre (2026-09-24)

- **Routes:** `/student/help` (FAQs + My tickets), `/student/help/new` (create), `/student/help/tickets/[id]` (conversation). Sidebar Help and dashboard help CTA point here (no longer public `/faq`).
- **FAQs:** Searchable accordion groups — Account, Subjects & practice, Access & billing, Technical help. Copy describes only shipped features and the shared Ghana syllabus; no invented payment terms, contacts, or response-time promises.
- **Tickets:** Session-derived identity (no name/email fields). Server Zod validation, draft preservation, hidden `client_submission_id` for create/reply. App server actions call the student RPCs only (no direct table writes). Priority/status forced to `open`/`medium` inside create RPC; students cannot set assignment, `is_admin_reply`, or `is_internal`.
- **Lifecycle (existing enums):** create → `open`. Admin later sets `in_progress` / `waiting` / `resolved` / `closed`. Student reply allowed unless `closed`; reply on `waiting`/`resolved` reopens to `open` inside `student_reply_to_support_ticket`. Internal notes (`is_internal`) hidden by RLS (`is_internal = false` for non-admins).
- **Security:** All prior policies on `support_tickets` / `support_ticket_replies` are dropped then recreated in 014 (not only renamed ones). Rate-limit helpers are not executable by students; keys/allowances are server-owned from `auth.uid()`. Replies use plain text nodes; bounded list/reply queries.
- **i18n:** EN/FR/IT UI strings. Ticket body text stays in the language the student wrote.
- **Admin remaining:** Sidebar Support / FAQ labels still placeholder. No admin inbox UI to reply, change status/priority, or manage FAQs. Public `contact_enquiries` still SQL-Editor only. **Do not claim the overall support service is operational until the admin inbox stage is verified.**
- **Verification:**
  - Unit: `src/lib/support/ticket.test.ts` (schema, drafts, reply rules, FAQ filter) — pass.
  - Isolated DB: `node scripts/local-014-support-verify/run.mjs` — **52/52 PASS** (historical text preserved; status update on short legacy rows; pgcrypto in `extensions`; anon/active/inactive/admin; direct INSERT denied; concurrent identical reply retries; submission-id reuse rejected; RPC spam rate-limited; cross-account; internal notes hidden; closed blocked; waiting reopen). Not applied to remote.
  - `npm run i18n:check`, `tsc`, production `next build` — pass (routes registered).
  - Fixture UI: `/dev/student-help`, `?view=new`, `?view=ticket` — screenshots below.
  - Live create/list/reply still needs remote 014 apply + authorised student accounts (deferred).
- **Screenshots (fixture):** `docs/screenshots/student-help-centre.png`, `student-help-tickets.png`, `student-help-create.png`, `student-help-conversation.png`.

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
