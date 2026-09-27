# Admin foundation: shell, dashboard, Team & permissions (2026-09-27)

Status: **implemented locally; remote application on hold**. Migration 018 is **prepared but not applied remotely**. No live admin roles were changed, and no real invitations were sent. Deployment steps are in `docs/admin-018-runbook.md`.

## 1. Model

Four separate things describe each administrator:

| Concept | Where | Notes |
| --- | --- | --- |
| Account role | `profiles.role = 'admin'` | Unchanged. Still required. On its own it no longer grants any admin capability. |
| Level | `admin_memberships.level` | `super_admin` (TabTech), `client_admin`, `sub_admin` |
| Team scope | `admin_memberships.team_id`, `manager_id` | Super admins have no team. A client admin always has a team. A sub admin has both a team and a manager (a client admin in that team), or neither (a TabTech sub admin). `created_by` is kept for history only and is never used as a boundary. |
| Status | `admin_memberships.status` | `active` or `suspended`. Suspension is used instead of deletion. |
| Permissions | `admin_memberships.permissions` and `delegable` | Keys come from a fixed registry. `delegable ⊆ permissions`, and only client admins can hold delegable keys. |

**Effective permissions** (`admin_effective_permissions(uid)`) are recomputed on every request:

- **Super admin:** every key.
- **Client admin:** their own grants.
- **TabTech sub admin:** their own grants, minus `team.manage`.
- **Team sub admin:** their own grants intersected with the manager's current effective delegable grants, and only while the manager is active.
- **Suspended or inactive account:** nothing.

Reducing a manager's permissions or delegable set, or suspending the manager, therefore removes elevated access immediately. Reducing a client admin's delegable set also trims the stored grants of their sub admins in the same transaction.

### Permission registry (`src/lib/admin/permissions.ts` ⇄ `public.admin_permission_registry`)

A unit test fails if the TypeScript registry and the migration drift apart.

| Key | Requires | Delegable | What it unlocks (implemented features only) |
| --- | --- | --- | --- |
| `support.view` | — | yes | Support inbox and ticket detail. For students who opened tickets, only name, country, candidate type, school and active flag, via `admin_support_students()`. Phone needs `students.view` as well. |
| `support.reply` | support.view | yes | Public replies; status and priority changes other than resolve/close |
| `support.notes` | support.view | yes | Internal notes |
| `support.close` | support.view | yes | Setting a ticket to resolved or closed |
| `students.view` | — | yes | Student profiles, attempts, answers and performance; registered-student count |
| `content.view` | — | yes | Subjects, topics and questions, including drafts |
| `content.edit` | content.view | yes | Create and edit subjects, topics and draft questions |
| `content.publish` | content.edit | yes | Publish questions, or edit or unpublish published ones |
| `payments.view` | — | yes | Subscriptions and payments; paid/trial counts |
| `audit.view` | — | yes | Audit history within the viewer's scope |
| `team.manage` | — | **no** | Client admins only: manage sub admins in their own team |

Presets: **Support agent** (the four support keys only), **Content editor**, **Content publisher**, and **Clear all**. There is intentionally no "Full access" preset. Super admin cannot be granted through permissions, invitations or level changes.

Exams, AI usage, FAQs, announcements, platform settings, security events, subscription-plan writes and question deletion remain **super-admin only**. No UI exists for them yet, so no permission keys were invented for them.

## 2. Permission matrix

| Action | Super admin | Client admin | Sub admin |
| --- | --- | --- | --- |
| View Team page | All admins | Self plus own sub admins | Denied |
| Invite client admin | Yes (existing team or new team) | No | No |
| Invite sub admin | Yes (TabTech or any team, under an active client admin) | Own team only; manager is forced to self | No |
| Edit permissions | Client admins and all sub admins | Own sub admins, within own delegable set | No |
| Mark permissions delegable | For client admins | No | No |
| Suspend or restore | Anyone except self; never the last active super admin | Own sub admins | No |
| Change level | Yes (never to super admin; grants reset) | No | No |
| Revoke invitation | Any | Own invitations | No |
| Create team | Yes | No | No |
| Modify self, a superior, a peer client admin or TabTech | — | Denied | Denied |
| Audit history | Everything | Own-team actors or targets (needs `audit.view`) | Needs `audit.view`; same scoping |
| Dashboard blocks | All | Only blocks for the permissions held | Only blocks for the permissions held |

## 3. Where each rule is enforced

The database is authoritative. Application checks only return friendlier errors earlier, and hiding navigation is presentation only.

| Layer | Enforcement |
| --- | --- |
| Request middleware (`src/proxy.ts`) | Anonymous `/admin/*` visitors are redirected to login. `/admin/invite` is exempt and is never used as a post-login target. |
| Admin layout (`src/app/(admin)/admin/layout.tsx`) | `getAdminContext()` calls `requireAdmin()` (live profile) plus `admin_current_access()` (live membership) on **every request**. There is no JWT claim or cross-request cache. Unconfigured, suspended or unavailable accounts see a state card instead of page content. |
| Section layouts | `subjects`, `topics` and `questions` need `content.view`; their `new` pages need `content.edit`; `support` needs `support.view`; `/admin/team` needs team management; `/admin/audit` needs `audit.view`. |
| Server actions | `requireAdminPermission()` runs before every content, support and team action, then the database call re-checks. `team-actions.ts` validates with zod and never forwards a submitted role. Client-supplied team IDs are re-derived in SQL. |
| RLS (migration 018) | Every earlier policy that used `is_admin()` is replaced with a specific `admin_has_permission()` check. The harness asserts from `pg_policies` that no table or storage policy still calls `is_admin()` or compares `role = 'admin'`. Examples: publishing needs `content.publish` in the row check; whole `profiles` rows are readable only by the owner and `students.view` holders; `subscriptions` and `payments` need `payments.view`; students still never see internal notes. `admin_memberships`, `admin_invitations` and `admin_teams` have no direct grants; access is only through RPCs. |
| `is_admin()` itself | Redefined through `admin_membership_is_live()`: an active admin profile plus an active membership, and for a team sub admin an active client-admin manager in the same team. Only four functions still call it, all verified from `pg_proc`: `admin_dashboard_summary`, which then gates each block by permission, and the three `*_core` functions, which are not executable by API roles and are reached only through permission-checking wrappers. |
| RPCs | The original save-question and ticket update/reply functions were renamed to `*_core` and revoked from `authenticated`. Wrappers with the original names check `content.edit`/`content.publish` and `support.reply`/`notes`/`close`. `admin_support_students()` returns the limited support contact fields. Team RPCs lock rows (manager before subordinate; all active super admins for super-admin status changes), check `expected_updated_at`, and enforce ceilings, dependencies, self/target rules and the last-super-admin rule atomically. |
| Function exposure | Every 018 helper is revoked from `public`, `anon` and `authenticated`. Only 19 `admin_*` entry points are executable by signed-in users, and none by `anon`. The harness checks this after emulating Supabase's default "grant everything in `public` to API roles" privileges. |
| Service role | `invite-actions.ts` (invitation preview and acceptance, section 4), plus the pre-existing audit writer (`src/lib/security/audit.ts`, called only after a permission-gated content write), rate limits and profile repair. `admin_invitation_preview`, `admin_invitation_account`, `admin_accept_invitation` and `admin_bootstrap_membership` are granted only to `service_role`. |
| Storage | Unchanged (avatars are owner-only). There are no admin storage paths. |
| Audit | `admin_write_audit` runs inside each team RPC (same transaction) and records actor, target, timestamp and before/after values. Rows are immutable (`audit_log_immutable` trigger). Token hashes, tokens and passwords are never written. Visibility goes through `admin_can_view_audit`. |

### Dashboard data (`admin_dashboard_summary`)

- One RPC returns only aggregates and bounded lists, and each block is included only if the caller holds its permission. A support-only account's network response therefore contains **no** student, finance, content or audit keys, not merely hidden ones.
- **"Awaiting staff reply":** status is `open` or `in_progress`, and there is no public staff reply at or after the latest student message (or the ticket creation time). Open tickets where staff spoke last are not counted.
- **Paid subscriptions** are `status = active`, `source = payment` and within their dates. Trials are counted separately.
- Lists are capped: content by subject (top 6), needs attention (5), recent activity (6), audit page (100 maximum), team directory (500).
- A failed query shows an error state. A permitted zero shows "0" or an empty message. There are no revenue figures, trends or system-health widgets, and no charts other than proportion bars computed from the real counts.

## 4. Invitations

1. The manager submits name, email, level, team/manager and permissions (server action).
2. The server generates 32 random bytes (base64url) and stores **only the SHA-256 hash**. The invitation expires after 72 hours (clamped to 1–168), is single use, has a unique pending invitation per email, and can be revoked.
3. `admin_create_invitation` refuses any email that already has an account (`email_registered_student`, `email_registered`), so existing accounts are never converted. It auto-revokes expired pending invitations and refuses duplicates.
4. **Delivery** goes through `src/lib/admin/invitation-delivery.ts`. In development it writes to `./.local-mail-sink/*.json` (git-ignored; verified with `git check-ignore`). In production the delivery mode is `none`:
   - `/admin/team` disables **Invite admin** and explains, in one line, that invitations are unavailable until email delivery is set up.
   - The server action refuses before any database write.
   - If delivery ever fails after creation, the invitation is revoked, so nothing appears to succeed.
5. The link is `/admin/invite#token=…`. The token stays in the **fragment**, so it never reaches server logs or Referer headers; the page also sends `referrer: no-referrer` and `noindex`. The client reads the fragment, strips it from the address bar, and posts the token in an action body. Tokens, hashes and passwords are never logged: `logAuthEvent` receives error codes only.
6. **Proof of mailbox control.** Only the invited mailbox receives the token. The server creates the auth account for the invitation's exact email (`email_confirm: true`) and stamps it with `app_metadata.admin_invitation_id`, which end users cannot set. `admin_accept_invitation` then requires:
   - that stamp to match this invitation;
   - the email to match;
   - the account to be created after the invitation, with no membership, subscriptions, attempts or tickets.

   **A self-registered account with the same email is never promoted**, even if it is new and has no activity.
7. **Rechecks at acceptance.** It re-checks the invitation state, that the inviter is still active and authorised, that the team and manager are valid, and re-intersects permissions with the current ceiling. It then sets the role, creates the membership, marks the invitation accepted, writes an audit row and signs the invitee in.
8. **Failure between account creation and membership** (`src/lib/admin/invite-acceptance.ts`, unit-tested):
   - **Retry after a crash.** A retry that finds the email taken asks `admin_invitation_account()` for the account stamped for *this* invitation that is still unbound and unused. If there is one, it sets the retrying invitee's new password and resumes on that account. If not, it answers "email registered" and touches nothing.
   - **Lost response.** If acceptance returns an error but the invitation is recorded as accepted by this account (the response was lost after commit), it proceeds to sign-in.
   - **Terminal errors** (revoked, expired, used, inviter no longer authorised, invalid team or manager): only the account stamped for this invitation, and only while it is still unbound and unused, is deleted. Unrelated accounts are never updated or deleted.

## 5. Migration and bootstrap (for review; nothing applied)

File: `supabase/migrations/20260927140000_018_admin_team_permissions.sql`

> **Breaking by design:** after 018, `is_admin()` requires a live membership. Existing admins see "Admin access is not set up yet" until they are mapped explicitly. Nobody is auto-promoted, and no account has been selected.

**Follow `docs/admin-018-runbook.md`.** It covers:

- The read-only admin listing and preflight checks.
- The exact bootstrap signature, with named-argument templates for super, client and sub admins, including existing client admins who cannot be invited.
- SQL Editor versus service-role execution.
- Applying 018 and the bootstrap in one transaction.
- Deployment order (database first, then app).
- Verification queries, login checks and recovery.

`scripts/create-initial-admin.mjs` only creates an account or re-activates an existing admin profile. It refuses to convert an existing student account, never assigns a level, and prints the bootstrap template.

## 6. Verification results

- **Real Supabase replay: not run.** `supabase db reset --local` needs the Supabase CLI and Docker, and neither is installed on this machine (no Docker, Podman or WSL). The remote database was not touched. To run it:
  ```bash
  npx supabase start                     # local containers from supabase/config.toml (project_id eps-local-isolated)
  npx supabase db reset --local          # replays supabase/migrations/* unchanged, then seed.sql
  EPS_LOCAL_SUPABASE_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
    node scripts/local-018-admin-team-verify/run.mjs   # same assertions against that database (loopback hosts only)
  npx supabase stop
  ```
- **Isolated harness (not Supabase):** `node scripts/local-018-admin-team-verify/run.mjs` uses embedded Postgres 18 (the local Supabase stack targets Postgres 15) with a minimal `auth` stub and Supabase's default API-role grants. It has no GoTrue, PostgREST or storage service. It replays every repository migration **unchanged**; the old `#`-line stripping was removed. Result: **141/141 PASS**, full list in `docs/verification/018-admin-harness-embedded.txt`. It covers:
  - **Suspended manager, legacy paths.** A sub admin whose manager is suspended, while their own row stays active, gets `is_admin()` false and `admin_current_access` reports suspended. Direct reads of tickets, replies, drafts, student profiles, audit and enquiries return nothing. The dashboard, contact lookup, note, ticket update, question save, audit list and team directory RPCs are refused, and so are all three `*_core` functions. Direct writes to replies, tickets, questions and subjects change nothing. Access returns when the manager is restored.
  - **Catalog audit.** No policy uses `is_admin()` or a raw admin role check. Only the four expected functions call `is_admin()`. Signed-in users can execute exactly 19 `admin_*` functions and `anon` none. Admin tables have no API grants.
  - **Support field scope.** No whole student rows for support-only staff. The contact lookup returns exactly seven support fields for students with tickets only, and phone only with `students.view`.
  - **Invitation binding and recovery.** A later self-registration with the invited email is not promoted and is never offered for recovery. An interrupted acceptance is found and completed on the same account. An account stamped for another invitation, or one with learning activity, is refused. The lookup is service-only.
  - Legacy unmapped admins losing access.
  - Support-only isolation: no subscriptions, payments, questions, audit or unrelated students; dashboard keys omitted.
  - Internal notes staying private from students.
  - Client-admin scoping: own directory, cross-team IDs, TabTech targets, self, levels, teams and peers all denied.
  - Delegation ceilings and dependencies; grants beyond the ceiling rejected.
  - Stale concurrency tokens; suspension and restoration taking effect on the next request; parent suspension and delegation reduction trimming sub admins.
  - Invitations: duplicate, expired, revoked, accepted, email mismatch, pre-existing account, existing student, existing admin, inviter suspended, direct accept/preview denied.
  - Registration still creating students even with role metadata.
  - Content edit versus publish, including direct RLS bypass attempts; `*_core` RPCs not callable.
  - Audit scoping, immutability and no token hashes in metadata.
  - Last-super-admin protection, including **concurrent mutual suspension** from two connections.
- **Unit tests:** `npm test` gives 175 pass and 2 skipped. This includes registry/SQL parity, navigation filtering, invite-path redirect rules, team rules, validation, error mapping and dashboard parsing. It also includes acceptance recovery (`invite-acceptance.test.ts`): a crash between account creation and membership followed by a retry on the same account, a lost response after commit, an unrelated same-email account left untouched, an account stamped for another invitation not reused, terminal-error cleanup limited to the invitation's own account, and non-terminal refusals keeping the account.
- **Other checks:** `npm run i18n:check` (1854 keys × EN/FR/IT), `npx tsc --noEmit`, `npm run lint` (0 errors; 1 pre-existing warning in the student unread provider) and `npm run build` all pass.
- **UI script (`scripts/tmp-phase2-shot/shot-admin.mjs`, production build with fixtures):**
  - No horizontal overflow at 1440, 768, 390 and 360.
  - Mobile drawer: focus moves inside, the menu scrolls, sign-out stays visible, Escape closes it and focus returns to the menu button.
  - Invite sheet focuses the first field; Escape closes it.
  - The editor shows "Unsaved changes", and dismissing the discard prompt keeps the sheet open.
  - Client admin: the level list offers only Sub admin, and 5 permissions outside the ceiling are disabled with reasons shown.
  - Nav and metrics per persona: super sees everything; client sees content, support, team and audit; support sees only Dashboard and Support with one metric.

## 7. Admin page inventory

| Route | Access | Status |
| --- | --- | --- |
| `/admin/login` | Public | Existing |
| `/admin/invite` | Public (token in fragment) | **New** |
| `/admin/dashboard` | Any configured admin; blocks by permission | **Rebuilt** |
| `/admin/subjects`, `/new`, `/[id]` | content.view (`new`: content.edit) | Existing, now gated |
| `/admin/topics`, `/new`, `/[id]` | content.view (`new`: content.edit) | Existing, now gated |
| `/admin/questions`, `/new`, `/[id]` | content.view (`new`: content.edit); publishing needs content.publish | Existing, now gated |
| `/admin/support`, `/tickets/[id]` | support.view (reply, notes and close checked separately) | Existing, now gated |
| `/admin/team` | Super admin or client admin with team.manage | **New** |
| `/admin/audit` | audit.view (scoped) | **New** |
| `/dev/admin-dashboard?as=super\|client\|support&theme=dark&state=error\|empty` | Dev fixture | New |
| `/dev/admin-team?as=super\|client&theme=dark&delivery=none` | Dev fixture (no actions sent); `delivery=none` shows the production "invitations unavailable" state | New |
| `/dev/admin-support` | Dev fixture, now in the new shell | Updated |

Navigation groups show only implemented destinations: Overview (Dashboard) · Learning content (Subjects, Topics, Questions) · People & access (Team & permissions) · Operations (Support) · System (Audit history).

## 8. Screenshots (`docs/screenshots/`)

- **Dashboards:** `admin-dashboard-super-desktop.png`, `admin-dashboard-client-desktop.png`, `admin-dashboard-support-desktop.png`, `admin-dashboard-super-desktop-dark.png`, `admin-dashboard-error-desktop.png`, `admin-dashboard-tablet-768.png`, `admin-dashboard-mobile-390.png`, `admin-dashboard-mobile-360.png`.
- **Drawer:** `admin-drawer-mobile-390.png`, `admin-drawer-mobile-360.png`.
- **Team:** `admin-team-super-desktop.png`, `admin-team-client-desktop.png`, `admin-team-super-desktop-dark.png`, `admin-team-invite-desktop.png`, `admin-team-invite-client-desktop.png`, `admin-team-editor-desktop.png`, `admin-team-tablet-768.png`, `admin-team-mobile-390.png`, `admin-team-mobile-360.png`, `admin-team-client-mobile-390.png`, `admin-team-client-mobile-360.png`, `admin-team-invite-mobile-390.png`, `admin-team-invite-mobile-360.png`, `admin-team-invite-unavailable-desktop.png`, `admin-team-invite-unavailable-mobile-390.png`.
- **Other:** `admin-support-shell-desktop.png`, `admin-invite-invalid-desktop.png`.

## 9. Remaining work (outside this foundation)

- A production invitation delivery channel (SMTP or a transactional provider) in `invitation-delivery.ts`. Until then, invitation creation stays disabled in production.
- A real `supabase db reset --local` replay on a machine with Docker (commands in section 6).
- Apply 018 remotely and run the bootstrap once the mapping has been approved (runbook).
- **Deferred UI work, no redesign needed:** a level-change control in the Team editor (`admin_change_member_level` exists and is tested) and team renaming (no RPC yet).
- An orphaned invitee account (stamped, unbound) left behind by an invitation that later expired blocks re-inviting that email. An operator removes it only after confirming the stamp.
- Management-page redesigns, student and payment admin pages, question import, AI and live payments.
