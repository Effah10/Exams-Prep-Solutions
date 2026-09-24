# RLS access matrix

Deny by default. Every public table has RLS enabled. A missing policy means no access for that role.

`anon` is unauthenticated public access. `authenticated` is a logged-in student or admin. `service_role` bypasses RLS and is server-only.

Admin checks use `public.is_admin()`, a `SECURITY DEFINER` function that reads `profiles` without recursive RLS.

## Matrix

| Data | Student | Admin JWT | Anon | Trusted server |
|---|---|---|---|---|
| Own profile | Read; update name, phone, country, candidate type, school | Read all profiles | None | Role and active-flag changes |
| Other profiles | None | Read | None | Manage |
| Subjects and topics | Read active | Full manage | Read active | Full |
| Questions, options, marking points | None | Full manage | None | Deliver safe payloads |
| Correct answers and explanations | None before submit | Full | None | Include in review after submit |
| Published exams and exam questions | None | Full manage | None | Catalogue and attempt creation |
| Attempts | Read own | Read all | None | Create, timeout, score |
| Attempt questions / safe snapshots | Read own | Read all | None | Write at attempt start |
| Attempt answer keys | Read own after submit | Read all | None | Write at attempt start |
| Attempt answers | Read own | Read all | None | Autosave and score |
| Topic performance | Read own | Read all | None | Recalculate after scoring |
| Plans | Read active | Full manage | Read active | Full |
| Subscriptions | Read own | Read all | None | Create, expire, replace |
| Payments | Read own | Read all | None | Create, verify, activate |
| Webhook events | None | None | None | Insert and mark processed |
| AI usage | Read own | Read all | None | Insert after each request |
| Tickets | Create own via RPC only; read own | Read and update all | None | Optional admin tooling |
| Ticket replies | Reply via RPC only; read own non-internal thread | Create admin/internal replies; read all | None | Optional |
| Support ticket rate limits | None | None | None | Consume via student RPCs / service helper |
| Contact enquiries | None | Read | None | Insert after validated public form |
| Contact enquiry rate limits | None | None | None | Consume via RPC |
| FAQs | Read published | Full manage | Read published | Full |
| Announcements | Read live student/all | Full manage | Read live student/all | Full |
| Public settings | Read `is_public` | Read and update | Read `is_public` | Full |
| Audit logs | None | Read | None | Insert |
| Security events | None | Read | None | Insert |

## Column privileges

Grants tighten RLS:

- Students cannot update `profiles.role` or `profiles.is_active`
- Students cannot insert or update attempts, scores, subscriptions or payments
- Students cannot select `questions` or `question_options`, so `is_correct` is not exposed by a broad published-question policy
- Webhook events have no browser grants

Admin content writes are allowed by RLS for later admin screens. Sensitive admin actions must still be checked in server code.

## Helper functions

| Function | Browser execute | Purpose |
|---|---|---|
| `is_admin()` | Authenticated | Stable admin check |
| `is_active_student()` | Authenticated | Active student check |
| `has_active_entitlement(uuid)` | No | Server entitlement check |
| `handle_new_user()` | No | Creates a student profile |
| `protect_profile_privileges()` | No | Blocks client changes to role and is_active |
| `admin_save_question(jsonb)` | Authenticated admin | Atomic question save |
| `consume_contact_enquiry_rate_limit(text, integer, integer)` | No | Durable public contact rate limit |
| `support_ticket_rate_limit_consume_for_uid(uuid, text)` | No | Internal UID rate limit (create 5/h, reply 20/h); not granted to clients |
| `consume_support_ticket_rate_limit(text, integer, integer)` | No (service_role only) | Ops helper; students must not call this |
| `student_create_support_ticket(category, text, text, uuid)` | Authenticated active student | Authoritative create; forces open/medium; owns student_id; UID rate limit; idempotent on submission id |
| `student_reply_to_support_ticket(uuid, text, uuid)` | Authenticated active student | Authoritative reply; ownership + closed + UID rate limit + reopen; idempotent on submission id |
