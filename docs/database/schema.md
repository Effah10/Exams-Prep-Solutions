# Database schema

Stage 2 foundation for the Exam Preparation Solutions Platform.

This document is the source of truth for tables, relationships, entitlement and trusted-server operations. Row-level security is summarised here and detailed in [rls-access-matrix.md](./rls-access-matrix.md). Migration filenames are listed in [migrations.md](./migrations.md).

## Design decisions

These changes improve on the original brief without changing the product intent:

1. **`exam_attempts.exam_id` is nullable** and **`subject_id` is required**. Practice sessions can be generated from subject and topic filters without a published exam row. Published mocks still use `exams` and `exam_questions`.
2. **`attempt_answer_keys` is separate from `attempt_questions.question_snapshot`**. The snapshot students can read during an attempt never includes correct answers, explanations, model answers or marking points.
3. **Trial is a zero-price plan** (`billing_interval = trial`, `trial_days = 7`). Paid plans keep `trial_days = 0`. Entitlement is always read from `subscriptions`, not from two different rules.
4. **A partial unique index** allows many historical subscription rows but only one `trial` or `active` subscription per student.
5. **Question order lives on `attempt_questions.display_order`**. A second `question_order` array was omitted to avoid two sources of truth.
6. **`is_admin()` is `SECURITY DEFINER`** with a fixed `search_path`, so admin checks do not recurse through `profiles` RLS.
7. **`platform_settings` rejects secret-like keys**. API keys, service-role values and webhook secrets must stay in environment variables.
8. **Scores, payments, webhooks, attempts and answer writes are not granted to student clients.** Stage 5 and Stage 7 must use trusted server code.

## Enums

| Enum | Values |
|---|---|
| `user_role` | `student`, `admin` |
| `candidate_type` | `school`, `private` |
| `question_type` | `objective`, `theory` |
| `question_status` | `draft`, `published`, `archived` |
| `difficulty_level` | `easy`, `medium`, `hard` |
| `exam_mode` | `practice`, `mock` |
| `attempt_status` | `in_progress`, `submitted`, `auto_submitted`, `abandoned` |
| `submission_reason` | `student`, `time_expired`, `auto_submitted`, `abandoned`, `system` |
| `billing_interval` | `trial`, `weekly`, `monthly`, `yearly` |
| `subscription_status` | `trial`, `active`, `expired`, `cancelled`, `past_due` |
| `subscription_source` | `trial`, `payment`, `admin` |
| `payment_provider` | `paystack` |
| `payment_status` | `pending`, `success`, `failed`, `abandoned` |
| `webhook_processing_status` | `received`, `processed`, `ignored`, `failed` |
| `ai_feature` | `tutor`, `mock-feedback`, `similar-question`, `study-recommendation` |
| `ai_response_status` | `success`, `error`, `rate_limited` |
| `ticket_category` | `account`, `billing`, `content`, `exam`, `technical`, `other` |
| `ticket_status` | `open`, `in_progress`, `waiting`, `resolved`, `closed` |
| `ticket_priority` | `low`, `medium`, `high` |
| `announcement_audience` | `all`, `students`, `admins` |
| `security_event_severity` | `low`, `medium`, `high` |

Public access is unauthenticated. It is not a database role.

## Tables

### Identity and security

**`profiles`**
- `id` references `auth.users.id`
- `role`, `full_name`, `phone`, `country_code`, `candidate_type`, `school_name`, `is_active`
- Created by `handle_new_user()` as `student` only
- Users may update their own profile fields except `role` and `is_active`. A trigger (`protect_profile_privileges`) blocks those column changes when `auth.uid()` is present. SQL editor promotion still works.

**`admin_audit_logs`**
- Append-only admin actions
- Written only by trusted server code

**`security_events`**
- Suspicious or security-related events
- Written only by trusted server code

### Learning content

**`subjects`** → many **`topics`** → many **`questions`**

**`questions`**
- Objective or theory
- `year`, `source`, `difficulty`, `explanation`, `model_answer`, `status`, `version`
- Topic must belong to the same subject
- Admins save a question and its options or marking points through `admin_save_question(jsonb)` so partial writes cannot land

**`question_options`**
- Labels `A`–`Z`
- `is_correct` is protected and is not included in student snapshots

**`theory_marking_points`**
- Individual `marks` per point

Students have no direct `SELECT` on `questions`, `question_options` or `theory_marking_points`.

### Exams and attempts

**`exams`**
- Published mock definitions
- `mode`, `duration_minutes`, `maximum_attempts`, `randomise_questions`, availability window

**`exam_questions`**
- Controlled question list and marks for a published exam

**`exam_attempts`**
- Practice or mock
- Timer fields: `started_at`, `expires_at`, `time_used_seconds`, `submitted_at`, `submission_reason`
- Score fields are server-written only

**`attempt_questions`**
- Exact questions used in an attempt
- `question_snapshot` is student-safe:

```json
{
  "question_id": "uuid",
  "version": 1,
  "question_type": "objective",
  "question_text": "...",
  "year": 2024,
  "source": "internal-placeholder",
  "difficulty": "medium",
  "subject_id": "uuid",
  "topic_id": "uuid",
  "options": [
    { "id": "uuid", "option_label": "A", "option_text": "...", "display_order": 1 }
  ]
}
```

**`attempt_answer_keys`**
- Protected snapshot: correct option ids, explanation, model answer, marking points
- Students may read this only after `submitted` or `auto_submitted`

**`attempt_answers`**
- One answer row per attempt question
- `is_correct` and `marks_awarded` are server-written

**`topic_performance`**
- Aggregated later by server scoring

### Plans and payments

**`subscription_plans`**
- Seeded: Trial GH₵0 / 7 days, Weekly GH₵30, Monthly GH₵100, Yearly GH₵1,150
- Amounts use `numeric(10,2)` and currency `GHS`

**`subscriptions`**
- Historical rows are kept
- Current entitlement is any row with `status` in (`trial`, `active`) and `expires_at > now()`

**`payments`**
- `reference` is unique
- Activation happens after verified server-side payment processing

**`payment_webhook_events`**
- Unique `(provider, event_id)` for idempotent webhook handling
- Browser roles have no access

### AI, support and settings

**`ai_usage_logs`** — usage history, inserted by server  
**`support_tickets`** / **`support_ticket_replies`** — after migration 014, students have no direct INSERT path. Creates go through `student_create_support_ticket`; replies through `student_reply_to_support_ticket` (ownership, closed guard, UID rate limits, reopen `waiting`/`resolved` → `open`, idempotent `client_submission_id`). Tickets carry a public `reference` (`EPS-T-…`). Admin reply INSERT remains via RLS (`is_admin_reply` + `is_admin()`). Internal notes (`is_internal`) are hidden from students by SELECT policy.  
**`support_ticket_rate_limits`** — durable hashed keys written only by security-definer helpers. No client grants.  
**`contact_enquiries`** — public Contact us form. Inserted only by trusted server code with the service role. Visitors have no direct table access. Administrators may read rows through RLS (`is_admin()`). Optional `user_id` is set when the sender is signed in.  
**`contact_enquiry_rate_limits`** — durable hashed keys for the public contact form. Service role only.  
**`faqs`** / **`announcements`** — public read of published rows  
**`platform_settings`** — non-secret configuration only

## Relationships

```mermaid
erDiagram
  auth_users ||--|| profiles : "id"
  profiles ||--o{ admin_audit_logs : writes
  profiles ||--o{ security_events : "may involve"
  profiles ||--o{ exam_attempts : takes
  profiles ||--o{ subscriptions : holds
  profiles ||--o{ payments : makes
  profiles ||--o{ support_tickets : opens
  profiles ||--o{ contact_enquiries : "may send"
  profiles ||--o{ ai_usage_logs : uses
  subjects ||--o{ topics : contains
  subjects ||--o{ questions : contains
  subjects ||--o{ exams : defines
  subjects ||--o{ exam_attempts : practised
  topics ||--o{ questions : groups
  topics ||--o{ topic_performance : measured
  questions ||--o{ question_options : has
  questions ||--o{ theory_marking_points : has
  questions ||--o{ exam_questions : assigned
  questions ||--o{ attempt_questions : snapshotted
  exams ||--o{ exam_questions : includes
  exams ||--o{ exam_attempts : attempted
  exam_attempts ||--o{ attempt_questions : contains
  attempt_questions ||--|| attempt_answer_keys : protects
  attempt_questions ||--o| attempt_answers : answered
  subscription_plans ||--o{ subscriptions : grants
  subscription_plans ||--o{ payments : priced
  subscriptions ||--o{ payments : may_create
  support_tickets ||--o{ support_ticket_replies : has
```

## Entitlement

Trial and paid access use the same rule:

1. Registration later creates a `subscriptions` row with `source = trial`, `status = trial`, `plan_id` = Trial, `expires_at = starts_at + 7 days`.
2. A verified payment later creates a new `subscriptions` row with `source = payment` and `status = active`. The previous current row must be expired or cancelled first so the unique current-subscription index is respected.
3. A student is entitled when this is true:

```sql
status in ('trial', 'active')
and starts_at <= now()
and expires_at > now()
```

`public.has_active_entitlement(student_id)` implements that check. Execute privilege is revoked from `anon` and `authenticated`. Only trusted server code should call it.

`platform_settings.trial_days` stores `7` as documentation for the application. It does not create a second entitlement path.

Cancelled subscriptions keep access until `expires_at` while `status` remains `trial` or `active`. After expiry, server code should set `status = expired`.

## First admin promotion

Do not assign admin from registration metadata, a public form or a client update.

1. The person signs up normally. `handle_new_user()` creates a `student` profile.
2. A project owner promotes that existing profile in the Supabase SQL editor:

```sql
do $$
declare
  target_id uuid;
begin
  select id
  into strict target_id
  from auth.users
  where email = 'your-admin@email.com';

  update public.profiles
  set role = 'admin',
      is_active = true
  where id = target_id;

  if not found then
    raise exception 'No public.profiles row exists for %. Register and confirm that account first.', target_id;
  end if;

  insert into public.admin_audit_logs (
    admin_id,
    action,
    entity_type,
    entity_id,
    metadata
  )
  values (
    target_id,
    'promote_admin',
    'profiles',
    target_id,
    '{"source":"sql_editor","reason":"first_admin"}'::jsonb
  );
end
$$;
```

3. Log out and log in again. The same SQL is also in `docs/architecture/authentication.md`.
4. Keep the number of admins small. Role changes stay on the service-role path or SQL editor.

## Trusted server operations

These must never accept the browser as the source of truth:

- Profile role or `is_active` changes
- Admin account promotion
- Creating practice or mock attempts
- Selecting and randomising questions
- Writing `question_snapshot` and `answer_key_snapshot`
- Saving and scoring answers
- Calculating `topic_performance`
- Creating trial or paid subscriptions
- Payment initialisation, verification and webhook processing
- Activating access after payment
- AI provider requests and `ai_usage_logs`
- Audit log and security event writes
- Reading unpublished questions for exam delivery

The service role key stays on the server. Client code uses the anon key and RLS.

## Seeded reference data

| Entity | Values |
|---|---|
| Subjects | English Language, Mathematics, Integrated Science, Social Studies |
| Plans | Trial GH₵0 / 7 days, Weekly GH₵30, Monthly GH₵100, Yearly GH₵1,150 |
| Settings | `trial_days`, `default_currency`, `entitlement_rule` |

`supabase/seed.sql` adds clearly labelled `[DEV]` topics for local development only. It does not add questions.
