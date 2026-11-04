# Authorised security test checklist (isolated environment)

Use only the local Supabase stack (or a dedicated throwaway project).  
`localhost` with `.env.local` pointing at hosted Supabase is **not** isolated.

## Cousin startup (isolated)

From the repo root on a machine with the Supabase CLI installed:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\local-security-test\start-security-test.ps1
```

That script starts **local** Supabase only, seeds walkthrough fixtures + security accounts, strips paid keys from the process environment, and runs `npm run dev` on `http://127.0.0.1:3000`.

Optional checks in another shell (same machine; do not point at hosted URLs):

```powershell
# After the starter has set local env in its process, or export the same local values yourself:
node scripts/local-security-test/verify-isolation.mjs
```

Login accounts are created by `seed-accounts.mjs` (`sec-admin@…`, `sec-student-a@…`, `sec-student-b@…`). Passwords stay in that seed file — do not paste them into chat or tickets.

Keep DeepSeek search fallback off. Do not run destructive tests, hosted mutations, paid calls, or deploy.

**Deployed commit:** treat Hostinger’s current commit as **unverified** unless checked directly in the panel. A supplied Hostinger screenshot previously showed `f2060e87`; older docs that cited `a31eb1a` are stale. This workspace’s local remediation is not proof of what production is running.

## Accounts (dummy)

| Role | Purpose |
| --- | --- |
| Student A | Owner of own practice, progress, tickets, tutor ops |
| Student B | Cross-account access attempts against Student A |
| Admin (test) | Admin routes / RPCs only; never use production admin |

Record profile UUIDs after seed. Put Student A/B UUIDs in `STUDENT_TUTOR_ALLOWLIST` for tutor checks.

## Findings log (per item)

For every finding record: **severity**, **component**, **safe reproduction**, **proposed fix**, **retest result**.  
A clean `npm audit` or Hostinger scan does **not** mean the system is secure.

---

## Checklist

### 1. SQL injection / unsafe dynamic SQL in RPCs

- [ ] Call student/admin RPCs with quoted, comment (`--`), and Unicode payloads in text args.
- [ ] Prefer RPCs that use bound parameters; flag any string-concatenated SQL in migrations/app code.
- [ ] Confirm harness `quoteName` rejects non-identifier table/column names (`src/lib/import/harness-db.ts`).

### 2. Student ownership / cross-account access

- [ ] Student B cannot read/update Student A submissions, progress, revision plan, tickets, avatar, tutor operations.
- [ ] Direct IDOR via UUID in URLs, server actions, and PostgREST filters.
- [ ] Confirm RLS denies cross-profile rows with the anon/authenticated key (not service role).

### 3. Admin routes, server actions, RPCs

- [ ] Unauthenticated and student sessions get denied on `/admin/*` and admin server actions.
- [ ] Narrow admin without `content.edit` / `content.publish` cannot publish or mutate restricted content.
- [ ] Service role is never shipped to the browser (`NEXT_PUBLIC_*` must not contain it).

### 4. Supabase RLS, storage, service key

- [ ] Storage buckets: Student B cannot read/write Student A objects; public buckets have no private exam content.
- [ ] Service role used only in server modules; no client import of admin clients.
- [ ] Local security DB only — never point this checklist at hosted production.

### 5. Auth, password recovery, sessions

- [ ] Recovery links expire / one-time; cannot reuse after password change.
- [ ] Session cookies: HttpOnly; `Secure` in production; no token leakage in URLs after exchange.
- [ ] Logout invalidates the session for subsequent authenticated fetches.

### 6. XSS and uploaded documents

- [ ] Rich text / DOCX import rendering does not execute script from fixture payloads.
- [ ] Avatar and document uploads reject unexpected MIME/types; stored content is not served as executable HTML.

### 7. Tutor URL fetch, redirects, AIA, SSRF

- [ ] `fetchTrustedPage` rejects private IPs, link-local, metadata hosts, non-https (except documented AIA http allowlist).
- [ ] Redirects cannot pivot to internal targets.
- [ ] AIA certificate retrieval stays on public hosts; size/timeout budgets hold.
- [ ] With `TUTOR_EXTERNAL_SEARCH` unset and keys removed, no paid Tavily/DeepSeek search runs.

### 8. Rate limits, usage caps, concurrent duplicates

- [ ] Student day tutor allowance: parallel duplicate `operationId` does not double-charge.
- [ ] External search budgets (student/app/month) refuse when exhausted without calling providers.
- [ ] Support/contact and auth endpoints respect existing rate limits under burst traffic.

### 9. Development / debug routes in production

- [ ] `/dev/*` returns 404 in a production build without `EPS_ALLOW_DEV_FIXTURES`.
- [ ] `/dev/import-save-harness*` returns **HTTP 404** in production even if `EPS_ALLOW_DEV_FIXTURES=1` and `EPS_IMPORT_HARNESS_URL` are set (prove with a live `next start` request, not assumption).
- [ ] `isImportHarnessActive()` / `loadHarnessDb()` stay inactive or throw in production.
- [ ] Production webpack build has **no** `harness-db` / `createRequire` warning.
- [ ] Internal cron routes require configured secrets; unauthenticated calls fail closed.

---

## Out of scope for this pass

- Hosted database writes or migration applies  
- Live payment capture  
- Real Resend / SMS / paid model or search calls  
- Push to the auto-deploy branch  
- Claiming “secure” from scanner green alone  
