# Authentication

Stage 3 source of truth for sign-up, session handling, password recovery and the first admin promotion.

## Roles

- `student` is assigned automatically by `handle_new_user()` when `auth.users` is created.
- Application fallback `resolveAppProfile()` inserts `role = 'student'` only when no profile exists. Query failures do not default the user to student. Existing roles are never overwritten.
- `admin` is never accepted from registration metadata or the browser.
- Public means logged out. It is not a stored role.
- There is no public admin registration page. The first admin is created with the local setup script below.

## First admin (local setup)

The intended local admin is `tabtechsystems@gmail.com`. That address is not created by student registration. Create or promote it with an explicit terminal command that reads `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from `.env.local`:

```bash
npm run admin:setup
```

The script:

1. Runs only when you invoke that command. It is not imported by the app and does not run on startup.
2. Prompts for full name, then a hidden password and confirmation, when the account does not exist.
3. Creates the Auth user with the email already confirmed, then sets `public.profiles.role = 'admin'`.
4. If the account already exists, leaves the password unchanged and only ensures the profile is an active admin.
5. Writes a `promote_admin` row to `public.admin_audit_logs`.
6. Never prints the password or service role key.

Sign in at `/admin/login` (unlisted; not linked from the public header). Successful admin login opens `/admin/dashboard`. A student who uses that page is signed out of the admin form and pointed to `/login`.

Do not add a public admin signup form or assign `admin` from the browser.

## Supabase Auth settings to configure

In the Supabase dashboard, open **Authentication**.

### 1. Providers → Email

- Enable the Email provider.
- Enable **Confirm email** for this verification pass and for production.
- Minimum password length: 8.

### 2. URL configuration

`NEXT_PUBLIC_APP_URL` must match **Site URL**, including protocol and without a trailing slash.

**Local development**

- Site URL: `http://localhost:3000`
- Redirect URLs (add every line):
  - `http://localhost:3000/auth/callback`
  - `http://localhost:3000/**`

The callback path must be listed. The `/**` wildcard remains useful for other auth redirects, but recovery no longer depends on query strings.

**Future production**

When the live origin is known, change Site URL and add matching Redirect URLs. Example:

- Site URL: `https://your-domain.com`
- Redirect URLs:
  - `https://your-domain.com/auth/callback`
  - `https://your-domain.com/**`

Keep the localhost entries while you still test on this machine. After go-live, set `NEXT_PUBLIC_APP_URL` to the live origin.

Do not list query-string variants as separate exact URLs and then omit the wildcard. Prefer the exact callback path plus `/**`.

### 3. Email templates

Custom template editing is blocked until custom SMTP is configured. The app is compatible with the **default** Confirm signup and Reset password templates (`{{ .ConfirmationURL }}`).

For recovery, request the reset on the same phone or computer that will open the email. The app stores a short-lived recovery cookie and uses `redirectTo` = `{APP_URL}/auth/callback` with no query string, so an exact Redirect URL of `http://localhost:3000/auth/callback` is enough.

Token-hash templates are optional later, after SMTP is enabled. They are not required for Stage 3.

### 4. Other

- Do not enable a public “user can choose role” setting.
- OTP expiry in **Authentication → Settings** should stay long enough for a person to open mail (default is usually one hour). Reused or prefetched links still expire; request a new one.

Environment variables already required:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `NEXT_PUBLIC_APP_URL` must match the Site URL, including protocol.
- `SUPABASE_SERVICE_ROLE_KEY` stays server-only.

## Session model

- Browser and server use `@supabase/ssr`.
- `src/proxy.ts` refreshes the session. Anonymous `/student/*` traffic goes to `/login?next=...`. Anonymous `/admin/*` traffic except `/admin/login` goes to `/admin/login?next=...`.
- `/admin/login` is a public unlisted page in its own route group, so the admin layout cannot redirect it.
- Student `/login` and `/register` share the compact authentication shell through explicit variants. Portal role checks stay on the login actions.
- Layouts call `requireStudent()` or `requireAdmin()` so role checks happen on the server. Unauthenticated admin routes redirect to `/admin/login`.
- Students who open protected `/admin/*` pages see an access-denied page. They are not silently sent to the student dashboard.
- Admins who open `/student/*` are sent to `/admin/dashboard`.
- Email links open `/auth/callback` as a page. The one-time PKCE code from the default template is consumed only after the user taps Continue.

## Password recovery

1. `/forgot-password` sets a short-lived recovery cookie and calls `resetPasswordForEmail` with `redirectTo` = `{APP_URL}/auth/callback`.
2. A fresh unused default-template link opens `/auth/callback`. Continue then opens `/reset-password` when the recovery cookie or `type=recovery` is present.
3. Updating the password shows a success message and a Continue button to the role home from `public.profiles.role`.
4. Failures are classified separately: expired token, missing PKCE verifier, rate limit, or redirect configuration. They are not all labelled as expired links.

## Unresolved configuration

- Custom SMTP, required before custom email templates can be edited.
- First admin account, created with `npm run admin:setup` before `/admin` content screens can be used.
- Redirect URLs should include `http://localhost:3000/auth/callback` (and `http://localhost:3000/**` if other callback query strings are used later).

