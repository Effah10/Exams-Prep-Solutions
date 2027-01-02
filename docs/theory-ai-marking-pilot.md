# Automatic theory marking

> From migration 183, every theory paper is marked by AI without enabling it per question or paper. Where this document says otherwise, [theory-marking-stabilisation.md](theory-marking-stabilisation.md) applies. The environment and cron settings below are still correct.

An admin enables automatic marking from the answer and marks already uploaded for a theory question. That action freezes authority into `theory_auto_guides` (criteria mode when typed marking points match the scheme; otherwise reference mode against approved suggestion text or `questions.model_answer`). A student submits. The submission is saved first. A database job then marks an eligible typed answer. A result that passes the structural checks is released without a per-answer Accept or Finalise click. Questions without an enabled guide, and answers that need a diagram, handwriting, or an attachment, stay on the marking screen.

**Enable vs Hostinger switch:** Enable / Disable on admin screens only persist question guide settings. They do not change Hostinger env. `THEORY_AUTO_MARKING` remains the master switch for the worker. Ordinary admin UI shows processing as Active / Paused / Unavailable (same on both tabs), and shows question-guide readiness separately (“Questions need setup”). Env names, cron, and provider steps stay in this document.

**Default policy:** `theory_auto_default_policy_v1` (version 1). Custom partial-credit text is optional; when absent, the versioned default is frozen into each job snapshot as `effectivePartialCreditRules`. App constant `THEORY_AUTO_DEFAULT_POLICY_V1` must match SQL `theory_auto_default_policy_text()`.

**Bulk marking:** Admins can queue existing unmarked submissions with **Mark selected automatically**. The request only inserts `theory_auto_jobs` (no provider call). Duplicate clicks for the same guide revision are idempotent. Manual drafts, already-marked papers, and leased/dispatched/unknown jobs are skipped.

`THEORY_AUTO_MARKING` defaults off and is separate from `TUTOR_AI_PROVIDER`. DeepSeek is used only when `THEORY_AI_PROVIDER=deepseek` as well. Hostinger has no resident worker. A scheduled request to `/api/internal/theory-auto-mark` can run one bounded batch. The default is 20 answers, four at a time, inside a 45-second budget. The route stays closed until `THEORY_AUTO_MARK_SECRET` is set.

## Migration 070 (import reference plain-text; local applied; hosted apply when ready)

File: `supabase/migrations/20261031120000_070_theory_auto_suggestion_plain_text.sql`

**Cause fixed:** imported `theory_suggested_solutions.working_content` uses `{ "blocks": [...] }`. Migration 069 only read `{ "suggestion": { "blocks": [...] } }`, so approved Social Studies 2022 answers (22/22 root-blocks) resolved as `missing_reference_answer` even though content existed and was approved on the parent question.

**Owner apply (hosted, after review):** keep worker as-is; apply 070 once in SQL Editor; do not re-run 069. Verify with:

```sql
select public.theory_auto_resolve_reference('a9f0f2b5-4e22-4301-883d-31234a5cac1a');
-- expect ok=true, source=approved_suggestion
```

No suggestion rows are rewritten. No silent re-approval.

## Migration 069 (applied on local isolated stack; hosted status must be confirmed read-only)

File: `supabase/migrations/20261028120000_069_theory_auto_reference_enable.sql`

**Hosted read-only checks (do not mutate):** in the SQL Editor, run only:

```sql
select version from supabase_migrations.schema_migrations
where version in ('20261025120000', '20261028120000') order by 1;

select proname from pg_proc
where pronamespace = 'public'::regnamespace
  and proname in (
    'admin_enable_theory_auto_from_bank',
    'admin_enqueue_theory_auto_bulk_attempts',
    'admin_theory_auto_setup_preview'
  )
order by 1;

select column_name from information_schema.columns
where table_schema = 'public' and table_name = 'theory_auto_guides'
  and column_name in ('marking_mode', 'reference_answer', 'policy_id', 'policy_version')
order by 1;
```

If those rows/functions/columns are missing, apply 069 only after 068 is present and `THEORY_AUTO_MARKING` is not `on`. If they are present, do not re-run the migration.

- Adds `marking_mode`, `reference_answer`, `policy_id`, `policy_version` on `theory_auto_guides`.
- RPCs: `admin_enable_theory_auto_from_bank`, `admin_enable_theory_auto_from_bank_bulk`, `admin_theory_auto_setup_preview`, `admin_enqueue_theory_auto_bulk`, `admin_enqueue_theory_auto_bulk_attempts`.
- Extends enqueue snapshots and `theory_auto_checked_result` for reference mode.
- Migrations **053–068** stay immutable. Do not edit them.

### Manual release steps for 069 (owner only)

1. Keep Hostinger `THEORY_AUTO_MARKING` unset / not `on`.
2. Apply 069 in the hosted SQL Editor as one transaction; record migration history the same way as earlier SQL Editor applications. Do not use `db push` while history is uncertain.
3. Deploy the app build that includes enable-from-bank UI, compact status badges, bulk enqueue, and reference-mode worker validation.
4. Confirm cron still returns `enabled: false` until you deliberately set `THEORY_AUTO_MARKING=on`.
5. Enable guides from uploaded answers on a controlled paper; optionally **Mark selected automatically** for existing unmarked submissions.
6. Turn the Hostinger switch on only for a capped test window, then unset it to pause without deleting jobs.

## Release preparation (27 October 2026) — not deployed yet

Local DeepSeek validation under the approved capabilities test guide (two examples only; not a claim for every subject):

| Local attempt | Assessment | Job | Provider operation |
| --- | --- | --- | --- |
| `3845a4a9-168b-41ca-a6b7-de61d1b18818` | **10 / 10 (100%)**, feedback saved | `successful`, DeepSeek | `successful` |
| `848589f0-7540-48ad-972a-f81b0cb6c199` | **5 / 10 (50%)**, feedback saved | `successful`, DeepSeek | `successful` |

Student UI blank-results bug was fixed locally (refresh + lift released marks). Typecheck after those fixes: `npx tsc --noEmit` passed. Migrations **053–067** stay unchanged. No paid calls, hosted SQL, commit, push or deployment were done in this preparation.

### Final migration file

Use exactly:

`supabase/migrations/20261025120000_068_theory_auto_marking.sql`

- SHA-256: `B224F9407A51BEB084E33556FF3DAEEC2A68E0828105F963925152553BD58717`
- Size: 69062 bytes
- Nothing in this file calls a provider. Apply it as one transaction in the hosted SQL Editor (`begin;` … file … `commit;`). Record it in migration history the same way as earlier SQL Editor applications. Do not use `db push` while history is uncertain.

### Compatibility while the rollout is off

The current production app remains compatible after 068 is applied **as long as `THEORY_AUTO_MARKING` is not `on`**:

- Manual theory marking and the suggestion path keep working.
- The worker route returns `{ "claimed": 0, "enabled": false }` when the secret matches and rollout is off; wrong/missing secret → HTTP 404.
- Eligible theory submits may insert `theory_auto_jobs` rows (or `needs_review` when there is no approved guide). That is enqueue only. No provider call happens until rollout is on and the cron hits the route.
- Do not approve live auto guides on hosted until the controlled test window.

### Rollout switch order (resolves earlier contradictory notes)

`THEORY_AUTO_MARKING` must stay **unset / not `on`** during migration and during app deployment. Enable it **only after** the deployed app and the Hostinger cron are configured and ready for a controlled test.

### Hostinger scheduler (available for this Node.js site)

Hostinger has no always-on worker. Use **hPanel → website dashboard → Advanced → Cron Jobs** (Node.js cron support documented since 8 October 2026). Prefer calling the app URL so the request runs inside the deployed Next process and reads Hostinger website environment variables. Do not assume a scheduled POST already exists — create this job.

1. Generate a long secret (for example `openssl rand -hex 32`). Do not put it in git or chat.
2. In Hostinger website environment variables, set:
   - `THEORY_AUTO_MARK_SECRET` = that secret (app auth for the route)
   - `THEORY_AI_PROVIDER=deepseek` (if not already set for theory AI)
   - `THEORY_AUTO_DAILY_CAP=5` (controlled online test)
   - leave `THEORY_AUTO_MARKING` unset
   - optional later: `THEORY_AUTO_BATCH_LIMIT`, `THEORY_AUTO_CONCURRENCY`, `THEORY_AUTO_REQUEST_BUDGET_MS`
3. Create the cron job:
   - Schedule: every minute → `* * * * *` (UTC)
   - Command (must be ≤ 255 characters; no `%`):

```bash
curl -sS -X POST -H "x-theory-auto-secret: PASTE_SAME_SECRET" https://examsprepsolutions.com/api/internal/theory-auto-mark
```

4. Secret storage: the **canonical** copy lives in Hostinger website env as `THEORY_AUTO_MARK_SECRET`. The cron command must also contain the same literal header value because hPanel cron does not inject website env into the curl command. Restrict who can view Cron Jobs. If the secret appears in cron output logs, rotate both the env var and the cron header together.
5. Before enabling rollout, run the cron once (or curl manually) and expect `{"claimed":0,"enabled":false}`.

### Disable processing without deleting queued jobs

Any of these stop provider dispatch and leave `theory_auto_jobs` rows intact:

- Unset `THEORY_AUTO_MARKING` or set it to anything other than `on` (preferred).
- Pause or delete the Hostinger cron job.
- Unset `THEORY_AUTO_MARK_SECRET` (route returns 404; prefer the rollout switch so a mistaken cron does not look like an outage).

Do not `DELETE` from `theory_auto_jobs` / `theory_auto_operations` to pause.

### Hosted verification queries (read-only before and after 068)

Before apply:

```sql
select to_regclass('public.theory_auto_jobs') as theory_auto_jobs;
-- expect null

select version from supabase_migrations.schema_migrations
where version in ('20261024120000','20261025120000')
order by 1;
-- confirm prior history practice; 068 must not already be listed
```

After apply:

```sql
select to_regclass('public.theory_auto_guides') as guides,
       to_regclass('public.theory_auto_jobs') as jobs,
       to_regclass('public.theory_auto_operations') as operations;

select proname from pg_proc
where pronamespace = 'public'::regnamespace
  and proname in (
    'theory_auto_enqueue_attempt',
    'theory_auto_claim_jobs',
    'theory_auto_mark_dispatched',
    'theory_auto_complete_job',
    'student_theory_auto_state',
    'admin_approve_theory_auto_guide'
  )
order by 1;
-- expect 6 rows

select has_table_privilege('authenticated', 'public.theory_auto_jobs', 'select') as auth_jobs_select,
       has_table_privilege('anon', 'public.theory_auto_jobs', 'select') as anon_jobs_select;
-- expect false, false

select status, count(*) from public.theory_auto_jobs group by 1 order by 1;
```

### Manual deployment order

1. Hosted SQL pre-checks (queries above). Keep Hostinger `THEORY_AUTO_MARKING` unset.
2. Apply `20261025120000_068_theory_auto_marking.sql` in one transaction. Record migration history. Run after-apply queries.
3. Deploy the application build that includes the student results / Review-and-submit / nav-loader fixes. Env on deploy: `THEORY_AUTO_MARKING` unset; set `THEORY_AUTO_MARK_SECRET` and `THEORY_AUTO_DAILY_CAP=5` when you are ready to configure cron (still leave marking off).
4. Create the Hostinger cron command above. Confirm `enabled: false`.
5. Approve **one** controlled test guide only. Submit the test paper(s).
6. Set `THEORY_AUTO_MARKING=on` and restart/redeploy as Hostinger requires for env changes. Watch the cron and the two-style outcomes (full and partial). Cap stays at 5 dispatches for this window.
7. To stop the test: unset `THEORY_AUTO_MARKING`. Jobs remain. Review marks before any wider guide approval.

### `tutor_pdf_extraction_seal` (separate from theory auto)

Local advisor flagged RLS disabled on `public.tutor_pdf_extraction_seal`. Inspection (no ALTER applied):

- Migration `057` creates the table and runs `revoke all … from public, anon, authenticated, service_role`.
- Local privileges: only `postgres` is granted; `anon` / `authenticated` / `service_role` have **no** `SELECT`/`INSERT`.
- Access is only through security definer functions `tutor_pdf_extraction_matches` and `tutor_curriculum_seal_matches` (and callers that use them). The table had **0** rows on the local isolated stack at inspection time.
- The advisor text (“fully exposed to anon/authenticated”) is therefore **misleading on this database**: table grants already block PostgREST. Enabling RLS with no policies is optional defense-in-depth for the table owner path; it is **not** required to unblock theory auto release.
- **Do not** run a blind `ALTER TABLE … ENABLE ROW LEVEL SECURITY` as part of 068. **Hosted:** run the same privilege checks below in the SQL Editor. If grants still match 057, no emergency change is needed for go-live. If hosted ever shows grants to `anon`/`authenticated`, fix that with a **separate** migration after review — not broad “allow all” policies.

```sql
select c.relrowsecurity, c.relforcerowsecurity
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname = 'tutor_pdf_extraction_seal';

select has_table_privilege('anon','public.tutor_pdf_extraction_seal','select') as anon_select,
       has_table_privilege('authenticated','public.tutor_pdf_extraction_seal','select') as auth_select,
       has_table_privilege('service_role','public.tutor_pdf_extraction_seal','select') as service_select;
```

Migration `supabase/migrations/20261025120000_068_theory_auto_marking.sql` remains unapplied on hosted until the owner runs the order above. It does not edit migrations 053–067.

One job is one submitted answer plus one frozen guide revision (`attempt_question_id`, `guide_revision`). It is not a limit of six students on a shared question. The six-run cap below belongs only to the older suggestion table and is counted per `attempt_question_id`. A dispatched automatic job that times out stays unknown. It is not queued again unless an admin with `assessments.mark` explicitly authorises a new operation. That decision is audited. The provider itself is not exactly-once.

Structural checks do not prove that a mark is educationally right. Keep the rollout off until teacher-marked comparisons have been reviewed. Theory marks stay out of Academic Rank. This path does not write the student tutor allowance.

# AI-assisted theory marking (pilot)

The sections below describe the manual suggestion path used for exceptions. An AI provider can suggest marks for one submitted theory answer. A suggestion on that path is never a result:

- A marker with `assessments.mark` chooses **Accept into draft**, edits the marks by hand, or chooses **Ignore**.
- Accepting writes the suggestion through the existing draft save (`admin_save_theory_assessment_question`), guarded by the assessment revision.
- On this suggestion path, **Finalise** is still required. The suggestion does not release a student result. Automatic release is the separate workflow above.

Manual marking works whether AI is on, off, failing or out of credit.

## Switching it on

Server env only (see `.env.example`). It is off unless `THEORY_AI_PROVIDER` is set, and an API key on its own enables nothing.

| Variable | Meaning |
| --- | --- |
| `THEORY_AI_PROVIDER` | `none` (default), `deepseek`, or `fake` (local only, refused when `NODE_ENV=production`) |
| `THEORY_AI_MODEL` | `deepseek-flash` (default) or `deepseek-v4-pro` |
| `DEEPSEEK_API_KEY` | Required for `deepseek`. Never `NEXT_PUBLIC_`; any `NEXT_PUBLIC_*DEEPSEEK*`/`THEORY_AI*` variable disables the feature |
| `DEEPSEEK_BASE_URL` | Default `https://api.deepseek.com`; must be https |
| `THEORY_AI_TIMEOUT_MS` | 5000 to 120000, default 30000 |
| `THEORY_AI_SUGGEST_MIN_CONFIDENCE` | 0.5 to 1, default 0.8 |
| `THEORY_AI_*_COST_PER_MTOK` | Optional prices for the cost estimate. Prices change, so none are hard-coded |

Invalid configuration disables AI and logs one `[theory-ai] disabled: …` line on the server, without the key.

## Privacy: what is sent to the provider

Only the following is sent:

- the frozen question text and nested part prompts from the attempt snapshot;
- the frozen part maximums;
- the student's submitted answer text;
- the **approved** marking-guide points: points whose approval (`approved_by`, `approved_at`, `approved_revision`) still matches their content. See [Marking-guide approval integrity](#marking-guide-approval-integrity).

The following is never sent:

- the student's name, email, phone, IDs, attempt ID or history;
- other questions;
- marker identity or comments;
- unapproved guide points;
- imported suggested solutions, which are not grading authority;
- admin metadata.

Point IDs are replaced by `p1`, `p2` and so on. There is no approved model-answer store yet, so no model answer is sent.

The browser never receives the key, endpoint, prompt or raw provider output. It only receives `enabled`, the run limit and the confidence threshold. The guide stays on the server and admin screens only. The student payload contains no AI data.

## Grading authority

The order is: approved marking guide, then (when one exists) an approved model answer, then the frozen question context. The server refuses to call the provider and returns **Needs manual review** when:

- there is no approved guide;
- a guide point cannot be mapped to a part;
- the approved points total less than a part's maximum;
- marks are unconfigured or conflicting;
- the question changed since the attempt;
- the approved guide was approved or edited after submission.

An answer with no text is suggested as 0 without any call.

Every run stores the exact authority it used (frozen scheme plus approved points) and its SHA-256 hash. Acceptance is refused (`AI_SUGGESTION_STALE`) if the guide or that question's marks changed since the run.

### Marking-guide approval integrity

Before 047, any admin with `content.edit` could write `approved_by` and `approved_at` straight into `theory_marking_points`, and a point kept its approval after its text or marks changed. Approval is now grading authority, so 047 makes it server controlled.

**The only approval operation is the theory import.** `admin_set_theory_import_rubric` checks `content.edit` and batch ownership, then records the approver (`auth.uid()`), the time (`now()`) and the reviewed rubric revision on the import item, and writes a `theory_import_set_rubric` audit row. `admin_save_theory_import_item` copies that approval onto the saved points. Clients cannot write import items or audit rows.

**The database enforces it:**

- Clients have no INSERT or UPDATE privilege on the approval columns. They keep column privileges on the content columns, so direct guide edits (subject to the 018 policy) still work.
- A guard trigger refuses any approval set outside a server function owned by the table owner (`MARKING_APPROVAL_FORBIDDEN`), including through `service_role`. It does not rely on any session flag a caller could set.
- The trigger stamps `approved_revision`, a server hash of the question, part, text, marks and order. Any change to those clears the approval. A write that leaves the content unchanged keeps it.
- At commit, a deferred check (`MARKING_APPROVAL_UNVERIFIED`) requires import evidence for every new approval: a theory import item saved to that question, whose current approval matches the approver, time and revision, which lists this exact point at this position, and whose approval was audited by that approver at that time. This also stops the SQL Editor or a new server function from approving without evidence, or borrowing another guide's approval.
- `approved_by`, `approved_at` and `approved_revision` are an all-or-nothing triple (042's pair check plus `theory_marking_points_approval_revision`). The approver foreign key is `on delete restrict`.

**Audit:** `approve_marking_point`, and `invalidate_marking_point_approval` with the reason `content_changed`, `withdrawn`, `deleted`, `superseded` or `unverified_at_migration`. The metadata records the question, part, approver, time, revision and acting user.

**AI authority** counts a point only when `approved_revision` equals the hash of its current content.

**On migration:** existing approvals that the import records still prove are kept and given a revision. All others are withdrawn and audited as `unverified_at_migration`. This includes approvals written directly, and imports whose staged rubric was edited after save. Re-approve such guides through the import before relying on AI for them.

**Unchanged:** the question editor (`admin_save_question`) replaces points unapproved, as before. Manual marking never reads approval.

### Concurrency and locks

The authority check in `admin_accept_theory_ai_suggestion` holds until the draft write commits. Acceptance locks content before the attempt:

1. the question row (`FOR UPDATE`);
2. that question's marking points (`FOR SHARE`);
3. the attempt (`FOR UPDATE`, as every marking RPC does);
4. the run row.

This matches the existing order: question edits lock the question and then its points, and paper starts lock questions before creating the attempt. Marking RPCs lock attempts but never content, so there is no cycle.

- The question lock blocks `admin_save_question`, the theory import save, and the foreign-key check of a new point.
- The point locks block direct point updates and deletes.
- An edit that commits first makes the acceptance re-check the new guide and refuse.

Every locking AI RPC (begin, accept, dismiss, complete) has `lock_timeout = 5s`. A timeout reaches the marker as "This question is being updated elsewhere. Try again in a moment." and leaves manual marking untouched. The 047 database proof runs these races with real concurrent sessions.

## Untrusted content and output validation

Student answers go into a JSON document that the system prompt declares to be data, never instructions. Instruction-like answers (for example "ignore previous instructions", "award full marks", or role or JSON injection) force **Needs manual review**.

The model output must parse against a strict schema, or the run fails with `malformed_output`. The schema requires:

- each supplied point ID exactly once;
- finite awards between 0 and the point's marks;
- confidence between 0 and 1.

Awards outside range fail with `invalid_result`. In addition:

- Part totals are summed and capped by the server.
- Provider, model and maximums come from server config and the frozen snapshot, never from the model.
- Credited points must quote evidence that appears in the answer. Otherwise the run becomes **Needs manual review**.
- The database checks marks again against the run's frozen targets.

## Confidence

Model confidence is the model's own, uncalibrated estimate. A result is shown as a suggestion only when all three hold:

- the model says `suggested`;
- confidence ≥ `THEORY_AI_SUGGEST_MIN_CONFIDENCE`;
- no review reason applies.

Otherwise it shows **Needs manual review**, with the reasons. Confidence never enables automatic finalisation.

## Provenance and usage (`theory_ai_marking_runs`, migration 047)

Each run records:

- provider, model and requester;
- question version, assessment revision and the draft marks at request time;
- the authority snapshot with its hash, and the input hash;
- decision, suggested marks, total, maximum and confidence;
- satisfied and missing points, explanation and review reasons;
- error code, tokens (input, output and cached), estimated cost and latency;
- the marker's accept or dismiss action, by whom and when.

Rows are append-only. A run changes once from pending to finished, and may then get one marker action. A trigger blocks any other edit. Acceptances are also written to `admin_audit_logs`.

Clients cannot read or write the table. Markers start runs and read them through `assessments.mark` RPCs. Results are written only by `theory_ai_complete_run`, which is granted to `service_role`.

`ai_usage_logs` is not reused for three reasons: students can read it, it blocks student deletion, and it has no model, token, cost or latency fields.

Each question allows one pending run at a time. A pending run stays pending. Three minutes does not abandon it or permit another provider call. An admin can record an audited decision to close that pending run and then start another. Each question allows at most 6 runs.

## Failures

Timeout, provider down, rate limit, insufficient balance, authentication, malformed or truncated output, and missing config are all recorded as failed runs where a run exists. The server logs the technical detail as `[theory-ai] …`.

The marker sees a plain message such as "Mark this answer manually". Manual marking is never blocked.

## DeepSeek request (checked against the official docs, 15 October 2026)

The request is `POST {DEEPSEEK_BASE_URL}/chat/completions` with `Authorization: Bearer`. Its body:

- `model`: `deepseek-flash` or `deepseek-v4-pro`, the only two documented IDs. The legacy `deepseek-v4-flash` is retired and is not accepted here.
- `messages`: one system message and one user message.
- `thinking: {"type": "disabled"}`: thinking is on by default, and `temperature` has no effect in thinking mode.
- `temperature: 0`.
- `response_format: {"type": "json_object"}`: the prompt contains the word "json" and an example shape, as JSON mode requires.
- `max_tokens`: 1 to 393216; the default here is 1500.
- `stream: false`.

No `user_id` is sent, so no student identifier leaves the server.

Responses are handled as follows:

- **HTTP status:** 401 means authentication, 402 insufficient balance, 400 and 422 a bad request, 429 a rate limit or the concurrency limit, and 500 or 503 unavailable.
- **`finish_reason`:** only `stop` is accepted. `length` means truncated, `content_filter` means filtered, and `insufficient_system_resource` or `aborted` mean unavailable. Anything else is a provider error.
- **Usage:** `prompt_tokens`, `completion_tokens` and `prompt_cache_hit_tokens`.

Pricing differs between peak and off-peak hours. The configured `THEORY_AI_*_COST_PER_MTOK` values give a single-rate estimate, so set them to the peak rates if you want an upper bound.

Sources:

- [Chat Completions API](https://api-docs.deepseek.com/api/create-chat-completion)
- [Models & Pricing](https://api-docs.deepseek.com/quick_start/pricing)
- [JSON Output](https://api-docs.deepseek.com/guides/json_mode)
- [Thinking Mode](https://api-docs.deepseek.com/guides/thinking_mode)
- [Error Codes](https://api-docs.deepseek.com/quick_start/error_codes)
- [Rate Limit & Isolation](https://api-docs.deepseek.com/quick_start/rate_limit)

The unit tests stub `fetch`. They prove the request shape and error handling, not provider compatibility. Only the opt-in smoke test below checks the live API.

## Verification

- `npm test`: unit tests with the fake provider and stubbed fetch. They make no network calls.
- `node scripts/local-047-theory-ai-verify/run.mjs`: an isolated embedded Postgres replay of all migrations, covering permissions, privacy, staleness, immutability, limits, concurrent guide edits during acceptance, lock timeouts and the student flow. It applies 047 on top of a pre-047 state (one import-approved guide, one forged approval) to prove the backfill. It then covers:
  - forged approval on insert and update by a content editor, the service role and the owner;
  - forged import or audit evidence;
  - editing, withdrawing and deleting approved points;
  - a real import approval and re-approval;
  - unauthorised callers of the approval operation;
  - AI authority ignoring a mismatched revision.
- The 042 to 046, 021 and content harnesses replay 047 too and cover the import, question-editor and manual-marking regressions.
- `node --experimental-strip-types scripts/local-047-theory-ai-eval/run.ts`: offline evaluation against examiner marks on synthetic cases, using the fake provider. Live mode needs `--provider=deepseek --confirm-spend` and a key set in the shell; `.env` files are not read.
- `node --experimental-strip-types scripts/local-047-theory-ai-smoke/run.ts --confirm-spend`: one paid DeepSeek call with a synthetic answer.
- `/dev/admin-theory-marking?view=mark` runs the real pipeline with the fake provider. Use `&ai=fresh|low|fail|injection|off` for the other states.

## Rollout (owner, manual)

Order matters: database first, then the application, with AI off. The current application does not depend on 047, so the gap between the two steps is safe. The new application starts and accepts AI runs only when AI is enabled. Its marking page always reads suggestions, but without 047 that read only logs `[theory-ai] runs` and shows none. The reverse order is still not supported.

1. **Read-only checks in the SQL Editor** of the intended project:
   - Confirm 046 is applied and 047 is not: `select to_regclass('public.theory_ai_marking_runs');` must return null.
   - Preview what the backfill touches: `select count(*) from public.theory_marking_points where approved_by is not null;`. Any of these points not proven by an import will lose approval and be audited.
   - Confirm the owners match: `select tableowner from pg_tables where schemaname = 'public' and tablename = 'theory_marking_points';` must equal `select pg_get_userbyid(proowner) from pg_proc where proname = 'admin_save_theory_import_item';`. Usually both are `postgres`. If they differ, stop: the approval guard would refuse import approvals.
2. **Apply 047.** Paste the whole file into the SQL Editor between an explicit `begin;` at the top and `commit;` at the bottom, then run it. The file contains no statements that cannot run in a transaction. With the explicit transaction, PostgreSQL commits nothing if any statement fails. Without it, this guide does not assume the SQL Editor rolls back earlier statements, so a failed run may leave a partial state. After any failure, run `rollback;`, then repeat the checks in step 3 to see exactly what exists before trying again. Do not edit applied migrations.
3. **Verify** (read-only):
   - `select count(*) from pg_proc where proname in ('admin_begin_theory_ai_run', 'admin_accept_theory_ai_suggestion', 'theory_marking_points_approval_guard', 'theory_marking_point_approval_evidence');` returns 4.
   - `select tgname from pg_trigger where tgrelid = 'public.theory_marking_points'::regclass and not tgisinternal order by 1;` lists the approval guard, the three audit triggers and the two `approval_verify` triggers.
   - `select has_column_privilege('authenticated', 'public.theory_marking_points', 'approved_by', 'UPDATE');` returns false.
   - `select count(*) from public.theory_marking_points where approved_by is not null and approved_revision is null;` returns 0.
   - `select count(*) from public.admin_audit_logs where action = 'invalidate_marking_point_approval';` shows how many approvals were withdrawn.
   - Record the migration in your migration history the way you have for earlier SQL Editor applications. Do not use `db push` while history is uncertain.
4. **Deploy the application** with `THEORY_AI_PROVIDER` unset (or `none`) and no `DEEPSEEK_API_KEY`. Check that manual marking, the question editor and the theory import (set the marking guide, approve, save) still work.
5. **Before enabling AI:**
   - re-approve, through the import, any guide that lost approval;
   - run the opt-in smoke test once with a synthetic answer;
   - then set `THEORY_AI_PROVIDER=deepseek`, the model and the key as server env vars, and redeploy.

   To switch AI off again, unset `THEORY_AI_PROVIDER`; manual marking is unaffected.
