# Supabase auth email templates

Paste these into the Supabase dashboard: Authentication → Emails → Templates.

Do not put secrets, API keys, or SMTP passwords in these templates. Custom SMTP (Resend) is configured separately under Authentication → Emails → SMTP Settings.

Production site: https://examsprepsolutions.com  
Support: support@examsprepsolutions.com

Keep the Supabase variables exactly as written. `{{ .ConfirmationURL }}` is the link Supabase builds from the Site URL and the allowed redirect URLs. Do not replace it with a hardcoded token.

Email confirmation must stay enabled.

## 1. Confirm signup

Subject:

```text
Confirm your Exam Prep Solutions account
```

Body:

```html
<h2>Confirm your email</h2>
<p>Thanks for creating an Exam Prep Solutions account. Press the button below to confirm <strong>{{ .Email }}</strong> and finish signing up.</p>
<p><a href="{{ .ConfirmationURL }}">Confirm my email</a></p>
<p>This link expires and can only be used once. After it opens, press Continue on the Exam Prep Solutions page. Opening the link from an email app does not finish confirmation by itself.</p>
<p>If you did not create an account, you can ignore this email. No account will be activated.</p>
<p>Exam Prep Solutions<br><a href="https://examsprepsolutions.com">https://examsprepsolutions.com</a><br><a href="mailto:support@examsprepsolutions.com">support@examsprepsolutions.com</a></p>
```

## 2. Reset password

Subject:

```text
Reset your Exam Prep Solutions password
```

Body:

```html
<h2>Reset your password</h2>
<p>We received a request to reset the password for <strong>{{ .Email }}</strong>.</p>
<p><a href="{{ .ConfirmationURL }}">Continue to password reset</a></p>
<p>This link expires and can only be used once. After it opens, press Continue to password reset. Email apps sometimes open links automatically, so the page waits for that button before the reset starts.</p>
<p>If you did not ask to reset your password, you can ignore this email. Your password will stay the same.</p>
<p>Exam Prep Solutions<br><a href="https://examsprepsolutions.com">https://examsprepsolutions.com</a><br><a href="mailto:support@examsprepsolutions.com">support@examsprepsolutions.com</a></p>
```

## 3. Change email address

Subject:

```text
Confirm your new Exam Prep Solutions email
```

Body:

```html
<h2>Confirm your new email</h2>
<p>Confirm <strong>{{ .NewEmail }}</strong> as the new address for your Exam Prep Solutions account. The current address is {{ .Email }}.</p>
<p><a href="{{ .ConfirmationURL }}">Confirm email change</a></p>
<p>This link expires and can only be used once. If you did not ask to change your email, ignore this message. Your address will stay the same.</p>
<p>Exam Prep Solutions<br><a href="https://examsprepsolutions.com">https://examsprepsolutions.com</a><br><a href="mailto:support@examsprepsolutions.com">support@examsprepsolutions.com</a></p>
```

Secure email change uses both `{{ .ConfirmationURL }}` and `{{ .NewEmail }}`. Leave both in place.

## 4. Invite user

Used when an administrator invites someone. Students do not sign up with this template.

Subject:

```text
You are invited to Exam Prep Solutions
```

Body:

```html
<h2>You are invited</h2>
<p>You have been invited to Exam Prep Solutions. Press the button to accept the invitation for <strong>{{ .Email }}</strong>.</p>
<p><a href="{{ .ConfirmationURL }}">Accept invitation</a></p>
<p>This link expires and can only be used once. If you were not expecting an invitation, you can ignore this email.</p>
<p>Exam Prep Solutions<br><a href="https://examsprepsolutions.com">https://examsprepsolutions.com</a><br><a href="mailto:support@examsprepsolutions.com">support@examsprepsolutions.com</a></p>
```

## 5. Magic link

The app accepts this link type, but student sign-in uses email and password. Paste this only if magic-link sign-in is turned on.

Subject:

```text
Your Exam Prep Solutions sign-in link
```

Body:

```html
<h2>Sign in to Exam Prep Solutions</h2>
<p>Use the button below to sign in as <strong>{{ .Email }}</strong>.</p>
<p><a href="{{ .ConfirmationURL }}">Sign in</a></p>
<p>This link expires and can only be used once. After it opens, press Continue. If you did not request a sign-in link, you can ignore this email.</p>
<p>Exam Prep Solutions<br><a href="https://examsprepsolutions.com">https://examsprepsolutions.com</a><br><a href="mailto:support@examsprepsolutions.com">support@examsprepsolutions.com</a></p>
```

## Manual checks after pasting

1. Site URL is `https://examsprepsolutions.com`.
2. Redirect URLs include `https://examsprepsolutions.com/auth/callback` and the local development callback if you still test locally.
3. Confirm email stays enabled.
4. Send one test of each template you enabled and open the link yourself. Press Continue. Do not rely on the email app opening the link.
    