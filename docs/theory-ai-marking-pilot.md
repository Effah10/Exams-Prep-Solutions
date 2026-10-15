# AI-assisted theory marking (pilot)

An AI provider can suggest marks for one submitted theory answer. A suggestion is never a result:

- A marker with `assessments.mark` chooses **Accept into draft**, edits the marks by hand, or chooses **Ignore**.
- Accepting writes the suggestion through the existing draft save (`admin_save_theory_assessment_question`), guarded by the assessment revision.
- The existing **Finalise** step is still required. AI never finalises, and the student flow is unchanged: Submit, then Awaiting assessment, then manual finalisation, then Assessed.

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

Each question allows one pending run at a time; a pending run older than three minutes expires as `abandoned`. Each question allows at most 6 runs.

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
