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
- Minimum password length: 8. The app also enforces a maximum of 72 characters on client and server.

### 2. URL configuration

`NEXT_PUBLIC_APP_URL` must match **Site URL**, including protocol and without a trailing slash.

**Local development**

- Site URL: `http://localhost:3000`
- Redirect URLs (add every line):
  - `http://localhost:3000/auth/callback`
  - `http://localhost:3000/**`

**Stable Vercel deployment**

- Site URL: `https://exams-prep-solutions.vercel.app`
- Redirect URLs:
  - `https://exams-prep-solutions.vercel.app/auth/callback`
  - `https://exams-prep-solutions.vercel.app/**`

Keep the localhost entries while you still test on this machine. After go-live, set `NEXT_PUBLIC_APP_URL` to the origin currently in use.

The exact `/auth/callback` path must be listed. The `/**` wildcard covers recovery query strings (`type=recovery`, `from=admin`, `token_hash`, `code`) so they do not need separate exact URLs. Do not list query-string variants as the only allowed URLs and then omit the wildcard.

### 3. Custom SMTP (Resend)

Custom templates can be saved only after SMTP is enabled. Use Resend as the SMTP provider **inside Supabase Auth**. Do not add `RESEND_API_KEY` to the Next.js application for this delivery path.

In **Project Settings → Authentication → SMTP Settings**:

- Host: `smtp.resend.com`
- Port: `465`
- Username: `resend`
- Password: the Resend API key from the Resend dashboard
- Sender email: a verified Resend domain address, for example `Exam Prep Solutions <noreply@your-domain>`
- Sender name: `Exam Prep Solutions`

No application environment variable is required for SMTP. Existing app variables remain:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `NEXT_PUBLIC_APP_URL` must match the Site URL, including protocol.
- `SUPABASE_SERVICE_ROLE_KEY` stays server-only.

### 4. Other

- Do not enable a public “user can choose role” setting.
- Link expiry is configured in **Authentication → Settings** in the Supabase dashboard. Do not invent an expiry time in templates or copy. Reused or prefetched links still fail; request a new one.

## Email templates

Paste these into **Authentication → Email Templates**. They use official Supabase variables only.

Callback query parameters the app accepts:

- `code` — PKCE exchange after Continue (`exchangeCodeForSession`)
- `token_hash` + `type` — OTP verification (`verifyOtp`)
- `type=recovery` — password recovery
- `type=signup` / `type=email` — signup confirmation
- `from=admin` — appearance and return links only; it does not assign a role
- `error`, `error_code`, `error_description` — classified failure redirects

### Confirm signup

**Subject:** Confirm your Exam Prep Solutions account

**Body:**

```html
<h2 style="color:#01357b;font-family:Arial,sans-serif;">Confirm your email</h2>
<p style="font-family:Arial,sans-serif;color:#12233f;line-height:1.5;">
  Hello,
</p>
<p style="font-family:Arial,sans-serif;color:#12233f;line-height:1.5;">
  Confirm this email to finish creating your Exam Prep Solutions account.
  Open the link on this device, then tap Continue on the next screen.
</p>
<p>
  <a href="{{ .ConfirmationURL }}" style="display:inline-block;background:#01357b;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-family:Arial,sans-serif;">
    Confirm email
  </a>
</p>
<p style="font-family:Arial,sans-serif;color:#52688a;font-size:13px;line-height:1.5;">
  If the button does not work, copy this link:<br />
  {{ .ConfirmationURL }}
</p>
<p style="font-family:Arial,sans-serif;color:#52688a;font-size:13px;">
  If you did not create this account, you can ignore this email.
</p>
```

Optional cross-device Confirm signup body (replace the two `{{ .ConfirmationURL }}` links above):

```html
<a href="{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=email">Confirm email</a>
```

### Reset password

**Subject:** Reset your Exam Prep Solutions password

**Body:**

```html
<h2 style="color:#01357b;font-family:Arial,sans-serif;">Reset your password</h2>
<p style="font-family:Arial,sans-serif;color:#12233f;line-height:1.5;">
  Hello,
</p>
<p style="font-family:Arial,sans-serif;color:#12233f;line-height:1.5;">
  Use this link to choose a new password for your Exam Prep Solutions account.
  Open it once, then tap Continue on the next screen.
</p>
<p>
  <a href="{{ .ConfirmationURL }}" style="display:inline-block;background:#01357b;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-family:Arial,sans-serif;">
    Reset password
  </a>
</p>
<p style="font-family:Arial,sans-serif;color:#52688a;font-size:13px;line-height:1.5;">
  If the button does not work, copy this link:<br />
  {{ .ConfirmationURL }}
</p>
<p style="font-family:Arial,sans-serif;color:#52688a;font-size:13px;">
  If you did not request this, you can ignore this email.
</p>
```

Recommended cross-device Reset password links (replace both `{{ .ConfirmationURL }}` occurrences):

```html
{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=recovery
```

### PKCE and devices

- `@supabase/ssr` uses PKCE by default. `{{ .ConfirmationURL }}` carries a one-time `code` that must be opened in the **same browser and device** that requested the email. The code verifier is stored in cookies. Opening the link in another app, device, or a prefetched in-app browser often fails; the app then asks for a new link.
- `token_hash` + `type` templates work across browsers and devices because `verifyOtp` does not need the PKCE verifier.
- Email apps sometimes prefetch links. The callback page waits for Continue before exchanging the code so a prefetch is less likely to consume it.

## Session model

- Browser and server use `@supabase/ssr`.
- `src/proxy.ts` refreshes the session. Anonymous `/student/*` traffic goes to `/login?next=...`. Anonymous `/admin/*` traffic except `/admin/login` goes to `/admin/login?next=...`.
- A recovery session (recovery cookie + authenticated user) that opens `/student/*` or protected `/admin/*` is sent to `/reset-password`. Login pages stay available so “Back to login” works. `/reset-password`, `/forgot-password` and `/auth/*` are not bounced away.
- `/admin/login` is a public unlisted page in its own route group, so the admin layout cannot redirect it.
- Student `/login` and `/register` share the compact authentication shell through explicit variants. Portal role checks stay on the login actions. Recovery uses the same shell without promotional feature cards.
- Layouts call `requireStudent()` or `requireAdmin()` so role checks happen on the server. Unauthenticated admin routes redirect to `/admin/login`.
- Students who open protected `/admin/*` pages see an access-denied page. They are not silently sent to the student dashboard.
- Admins who open `/student/*` are sent to `/admin/dashboard`.
- Email links open `/auth/callback` as a page. The one-time PKCE code from the default template is consumed only after the user taps Continue.

## Password recovery

1. `/forgot-password` (or `/forgot-password?from=admin`) stores a short-lived httpOnly recovery cookie with portal appearance only, then calls `resetPasswordForEmail`. `redirectTo` is `{APP_URL}/auth/callback?type=recovery` and, from the admin page, `&from=admin`.
2. The confirmation copy is always: “If an account exists for this email, you’ll receive a password reset link.” The app does not reveal whether the email belongs to a student, administrator, or any account.
3. A fresh unused link opens `/auth/callback`. Continue exchanges `code` or verifies `token_hash` with `type=recovery`, then opens `/reset-password`. Implicit hash sessions (`access_token` / `refresh_token`) call `establishRecoveryIntentAction` before opening `/reset-password`, so the recovery cookie exists on that browser.
4. `/reset-password` requires both the recovery cookie and `getUser()`. A query parameter such as `?type=recovery` never authorises the change. Login pages that already hold a recovery session redirect to `/reset-password` instead of the dashboard.
5. The new password is saved with `updateUser({ password })` using the same 8–72 character policy as registration. Success is shown only after Supabase confirms the update.
6. After success the app calls `signOut({ scope: "local" })` and clears the recovery cookie. That ends this browser’s recovery session so it cannot open student or admin dashboards. Other devices are not signed out by this local sign-out. The user must sign in again through the portal that matches their stored profile role (`/login` or `/admin/login`). Portal `from=admin` only affects appearance and fallback return links.
7. Invalid, expired, already-used, or missing recovery credentials show “Request a new link”.
8. Failures are classified separately: expired token, missing PKCE verifier, rate limit, redirect configuration, or connection error. They are not all labelled as expired links. A 60-second resend cooldown is a UX aid only; provider rate limits still apply.

## Unresolved configuration

- Enable Resend SMTP in the Supabase dashboard, then paste the templates above. Live email delivery is not covered by automated tests.
- First admin account, created with `npm run admin:setup` before `/admin` content screens can be used.
- Confirm Site URL and Redirect URLs for the origin you are testing (`localhost` or the Vercel deployment).

