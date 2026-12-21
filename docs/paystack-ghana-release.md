# Paystack Ghana release checklist

## Local provider acceptance

In the Paystack Dashboard, switch to Test mode and open Settings → API Keys & Webhooks. Set the following in the release checkout's ignored `.env.local`. Bring up a disposable Supabase project and point the app's Supabase variables at that project before starting Next.js.

```dotenv
PAYSTACK_MODE=test
PAYSTACK_ALLOW_LIVE=false
PAYSTACK_MOCK=false
PAYSTACK_CHECKOUT_ENABLED=true
PAYSTACK_SECRET_KEY=<sk_test_…>
PAYSTACK_CHANNELS=mobile_money,card
PAYSTACK_FEE_POLICY=absorb
NEXT_PUBLIC_APP_URL=http://127.0.0.1:3114
```

The checkout initializes on the server and redirects to Paystack's hosted page. It does not need `PAYSTACK_PUBLIC_KEY`. Leave `PAYSTACK_WEBHOOK_SECRET` unset to verify Paystack's signature with the test secret key. Keep all keys out of Git and logs. Do not set optional fee amounts or enable student fee pass-through without confirming the merchant's agreement.

The local browser return URL is `http://127.0.0.1:3114/student/payments/callback`. For provider webhooks, route only `POST /api/payments/paystack/webhook` through a temporary HTTPS hostname. Register `https://<test-tunnel-host>/api/payments/paystack/webhook` under the Paystack **Test** configuration, then remove it and close the tunnel after testing. A localhost webhook URL cannot receive provider traffic. If an HTTPS browser return is required, defer that check to the approved hosted TEST window on the existing production domain.

Use the existing three verified transactions as acceptance evidence. For any scenario requiring a new transaction, use the [Paystack Ghana test instruments](https://paystack.com/docs/v2/gh/developer-tools/integration/test-payments). Verify a card and an MTN Mobile Money payment in the Paystack test dashboard, then check the callback, signed webhook, receipt, and entitlement for each reference. Check declined, cancelled, pending, late, duplicate, amount mismatch, promotion, expiry, refund, and reversal cases before sign-off.

## Owner-managed database rollout

Run [the read-only preflight](../scripts/preflight-payments-environment.sql) on the intended project and confirm the project reference before proceeding. Check migration history on that same project. Stop for a data review if existing payments are present without the new environment column. `20261210121000_164_paystack_checkout_fulfilment.sql` defaults existing payment rows to `test`.

Apply only the pending files below, in order, using a separate committed transaction per file. The first file adds enum values that later files use. Because these timestamps precede applied examination migrations, use a targeted owner-managed migration workflow and record each applied timestamp. Avoid a full replay or a command that sweeps in unrelated out-of-order migrations. Leave already-applied import and examination migrations intact.

1. `20261210120000_163_paystack_checkout_promotions.sql`
2. `20261210121000_164_paystack_checkout_fulfilment.sql`
3. `20261210123000_165_payment_extension_current_access.sql`
4. `20261210140000_166_payment_refund_state_transitions.sql`
5. `20261215120000_167_paystack_single_open_checkout.sql`
6. `20261216120000_168_paystack_test_entitlements.sql`
7. `20261217120000_169_paystack_test_access_gate.sql`
8. `20261217121000_170_paystack_payment_notifications.sql`

The owner's SQL Editor history identifies these separate released files. Do not replay them with the Paystack files:

- `20261211120000_163_import_review_warning_resolution.sql`
- `20261214120000_164_frozen_mixed_theory_selection.sql`
- `20261215200000_164_import_objective_review_ack_repair.sql`

Capture the active subscription rows and grants before migration. Run the preflight again afterwards to confirm the new signatures and grants, then compare those baseline rows. The entitlement gate keeps the original active/trial status and validity-window rules. Manual administrator grants use the same subscription rows. TEST access adds an owner-only alternative.

Postflight checks:

```sql
begin read only;
select to_regclass('public.billing_test_accounts') as tester_accounts,
       to_regclass('public.billing_test_entitlements') as test_entitlements,
       to_regclass('public.billing_email_jobs') as notification_jobs;
select pg_get_functiondef('public.has_active_entitlement(uuid)'::regprocedure);
select has_function_privilege('authenticated', 'public.billing_queue_receipt_resend(text)', 'EXECUTE') as student_can_request_resend,
       has_function_privilege('authenticated', 'public.billing_claim_email_jobs()', 'EXECUTE') as student_can_claim_jobs,
       has_function_privilege('service_role', 'public.billing_claim_email_jobs()', 'EXECUTE') as service_can_claim_jobs;
rollback;
```

Expected permissions are true, false, true in that order.

## Controlled TEST on the production domain

Hosted acceptance requires owner approval and explicit opt-in. `20261216120000_168_paystack_test_entitlements.sql` routes TEST fulfilment and refunds to an isolated purchase ledger. Checkout, payment history, receipt access and the Plans summary now check database tester approval. The production guard remains closed by default. Only after database and deployment approval, set `PAYSTACK_HOSTED_TEST_ENABLED=true` and configure `PAYSTACK_TEST_CHECKOUT_EMAILS` with the exact approved tester email addresses. The checkout action also requires active database approval for the authenticated student. Both controls must pass. Existing TEST rows linked to a legacy subscription require separate disposable reconciliation. The TEST ledger rejects legacy linked and promotional transactions to protect shared records.

Approve a tester by provisioning their existing student ID in `billing_test_accounts` through a privileged maintenance path. Revoke approval by setting `revoked_at`. Keep the row for payment history. A checkout admitted while approval was active can settle or be refunded after revocation, while the owner access RPC stops returning TEST entitlement immediately. Revocation and the checkout feature switch are separate controls.

The existing Hostinger application is the intended deployment target. Keep checkout disabled there with PAYSTACK_CHECKOUT_ENABLED=false, PAYSTACK_MODE=test, PAYSTACK_ALLOW_LIVE=false and PAYSTACK_MOCK=false until isolation has been implemented, replayed in disposable Supabase and reviewed. Keep the server-side feature switch available for immediate rollback. Existing student access must continue independently.

- Browser callback: https://examsprepsolutions.com/student/payments/callback
- Paystack Test webhook: https://examsprepsolutions.com/api/payments/paystack/webhook

Register the Test webhook only after the approved isolated release is deployed. Test browser-closed fulfilment and repeated signed delivery before allowing broader access. Verify ordinary users and production entitlement queries cannot see or use tester access, and that TEST receipts, refunds, revenue reports and email recipients remain within the tester scope.

### Approve or revoke an existing TEST student

After the approved payment migrations are present, substitute the existing student's
profile UUID. Run these statements manually as the database owner. Verify the
UUID against the intended student account before executing either operation.

Approve or reapprove:

```sql
insert into public.billing_test_accounts (student_id, revoked_at)
values ('<student-profile-uuid>'::uuid, null)
on conflict (student_id) do update set revoked_at = null
returning student_id, revoked_at;
```

Revoke:

```sql
update public.billing_test_accounts
set revoked_at = now()
where student_id = '<student-profile-uuid>'::uuid
  and revoked_at is null
returning student_id, revoked_at;
```

These statements provision access records only. Keep
`PAYSTACK_CHECKOUT_ENABLED=false` on Hostinger during release preparation.

## Payment email scheduler

Set these server-side values after approval. Verify the sending domain in Resend and set an address on that domain.

```dotenv
RESEND_API_KEY=<server-only Resend key>
BILLING_EMAIL_FROM=Exam Prep Solutions <receipts@examsprepsolutions.com>
BILLING_EMAIL_TEST_RECIPIENTS=<comma-separated approved tester email addresses>
BILLING_EMAIL_CRON_SECRET=<random secret of at least 32 characters>
NEXT_PUBLIC_APP_URL=https://examsprepsolutions.com
```

Use the existing Hostinger plan's custom Cron Jobs feature if available. Store the bearer header in a private file outside the web root readable only by the scheduler account. The file contains one line, `Authorization: Bearer <same secret>`. Schedule this command every five minutes in UTC, or use a trusted scheduler with the same HTTPS request if this plan lacks custom cron.

```sh
curl --silent --show-error --fail --max-time 60 --request POST --header @/private/path/billing-email-header https://examsprepsolutions.com/api/internal/billing-email
```

Expect HTTP 401 without the bearer header and HTTP 200 with a processed count when both sender settings exist. Test a successful notification and repeat the scheduler call. Check the student's receipt and Resend activity. The job table records provider acceptance and retries. Final inbox delivery is verified in Resend. Only approved, allowlisted TEST identities are eligible. Expiry reminders cover paid LIVE subscriptions in the final 72 hours and are deduplicated per expiry. Resends are capped at three per student per rolling day and one per receipt every 15 minutes.

[Hostinger custom cron jobs](https://www.hostinger.com/support/1583465-how-to-set-up-a-cron-job-at-hostinger/) ? [Resend idempotency window](https://resend.com/docs/dashboard/emails/idempotency-keys)

## Production launch gates

During approved hosted TEST acceptance, record the genuine webhook delivery ID and the resulting payment and access state. The locally signed webhook regression covers signature validation and replay, while Paystack delivery requires a reachable staging endpoint. Use controlled recipient addresses or a mail capture service for student notification acceptance. Verify confirmation and receipt delivery, resend limits, retry deduplication, failure notices and expiry reminders before enabling student billing email.

Keep `PAYSTACK_CHECKOUT_ENABLED=false` during deployment. Preserve the existing `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and server-only `SUPABASE_SERVICE_ROLE_KEY`; set `NEXT_PUBLIC_APP_URL=https://examsprepsolutions.com`. Confirm the exact committed build in Hostinger Deployments before smoke testing. Keep TEST payment traffic on disposable infrastructure until hosted TEST checkout is explicitly approved.

Live settings, only after launch approval and provider acceptance:

```dotenv
NEXT_PUBLIC_APP_URL=https://examsprepsolutions.com
PAYSTACK_MODE=live
PAYSTACK_ALLOW_LIVE=true
PAYSTACK_MOCK=false
PAYSTACK_CHECKOUT_ENABLED=false
PAYSTACK_SECRET_KEY=<sk_live_…>
PAYSTACK_CHANNELS=mobile_money,card
PAYSTACK_FEE_POLICY=absorb
```

Set the Paystack Live webhook to `https://examsprepsolutions.com/api/payments/paystack/webhook`. The checkout sends `https://examsprepsolutions.com/student/payments/callback` as its browser return URL. Verify Ghana card and Mobile Money availability and the merchant's actual fee agreement in the merchant dashboard. Enable checkout only after configuration and migration verification. Confirm product prices remain GHS 30, 100 and 1,150, and check registration, the seven-day trial, checkout, pending status, receipt and renewal carry-forward with approved test accounts.

For rollback, set `PAYSTACK_CHECKOUT_ENABLED=false` first. Leave `PAYSTACK_HOSTED_TEST_ENABLED=true` temporarily for outstanding hosted TEST references if TEST was enabled. Turn it off after reconciliation. Keep the payment schema, provider keys, webhook and reconciliation available for existing references. Disable the cron job separately if email needs to be paused. Preserve payment, promotion and subscription history. If a code rollback is necessary, keep a compatible fulfilment handler online until in-flight payments are reconciled. Do not drop payment columns, reverse completed transactions, or remove subscriptions as part of application rollback.

## Owner deployment sequence

1. Review the local verification and approve branch publication.
2. Run the read-only preflight on the intended project. Record the five existing subscriptions and any administrator grants.
3. Apply only the verified pending payment migrations in the order above, with one committed transaction per file. Run the postflight before changing application configuration.
4. Deploy the reviewed commit through the existing Hostinger application with checkout disabled. Confirm the deployed commit and exercise existing student access.
5. Verify that ordinary students cannot open checkout, access a foreign receipt, or export payment records. Verify that administrator filters and totals separate TEST and LIVE.
6. Keep `PAYSTACK_MODE=test`, `PAYSTACK_ALLOW_LIVE=false`, `PAYSTACK_MOCK=false`, and a server-only TEST `PAYSTACK_SECRET_KEY`. Configure the scheduler only after verifying the Resend sender and allowlist. Exercise receipt ownership, repeat delivery, expiry notification and audit visibility.
7. After explicit hosted TEST approval, set `PAYSTACK_HOSTED_TEST_ENABLED=true` and configure `PAYSTACK_TEST_CHECKOUT_EMAILS`. Set `PAYSTACK_CHECKOUT_ENABLED=true` only for the acceptance window, then verify one approved tester payment through both provider verification and a genuine signed webhook. Replay the event and verify a single purchase and email. Compare the genuine access baseline, revoke tester access, and confirm that verification of outstanding payments is still available.

## Publish the reviewed branch

After release approval, run these commands inside the existing release worktree. Inspect the staged name list before committing. Keep the existing temporary-file deletion unstaged.

```powershell
git switch release/paystack-ghana
git add -- docs/paystack-ghana-release.md messages next.config.ts package.json package-lock.json scripts/preflight-payments-environment.sql scripts/verify-paystack-local.sql scripts/verify-paystack-refund-transitions.sql src supabase/migrations tsconfig.json
git diff --cached --name-status
git diff --cached --check
git commit -m "Complete Paystack Ghana billing release"
git push origin HEAD:refs/heads/release/paystack-ghana
```

## Hostinger payment switches

The checkout button requires a matching key and mode plus the checkout switch.
Hosted TEST also requires the canonical HTTPS app and Supabase origins, the
hosted TEST opt-in, an exact sign-in email match, and active database approval.
The app leaves existing references eligible for reconciliation when only the
new checkout switch is disabled. Use the existing production site and database.

| Variable | Approved hosted TEST window | Separately approved LIVE launch |
| --- | --- | --- |
| NEXT_PUBLIC_APP_URL | https://examsprepsolutions.com | https://examsprepsolutions.com |
| NEXT_PUBLIC_SUPABASE_URL | Existing production Supabase URL | Same |
| PAYSTACK_MODE | test | live |
| PAYSTACK_ALLOW_LIVE | false | true |
| PAYSTACK_MOCK | false | false |
| PAYSTACK_HOSTED_TEST_ENABLED | true | false, after settling outstanding TEST references |
| PAYSTACK_TEST_CHECKOUT_EMAILS | Exact approved sign-in emails, comma separated | Unset |
| PAYSTACK_SECRET_KEY | Server-side TEST secret | Server-side LIVE secret |
| PAYSTACK_WEBHOOK_SECRET | Unset to use the TEST secret | Unset to use the LIVE secret |
| PAYSTACK_CHECKOUT_ENABLED | false until approval, then true during acceptance | false until approval, then true |
| PAYSTACK_CHANNELS | card,mobile_money | card,mobile_money |
| PAYSTACK_FEE_POLICY | absorb | absorb |

The eight production payment migrations have already been applied. For this UI
release, use the runbook postflight and compare the recorded subscription
fingerprints. Skip the migration execution section during deployment.

### Diagnosing disabled checkout

Read the server-only billing log for the disabled reason. It contains a bounded
reason code and payment mode without an email, student ID, key, or reference.
Check the checkout switch, key prefix and the LIVE opt-in first. For hosted TEST,
check the canonical HTTPS app and production database origins, the hosted TEST
opt-in and the email allowlist, then confirm the student's database approval.

The official Paystack popup resumes a server-initialised transaction with its
access code. No PAYSTACK_PUBLIC_KEY is required. Configure the server-only
PAYSTACK_SECRET_KEY and use the callback and webhook URLs above. The selected
Card or Mobile Money channel is passed to Paystack when the server initialises
the transaction. Cancellation returns to payment verification and the pending
recovery screen when the payment has not settled.

### TEST to LIVE handover

1. Disable new checkout while still in TEST mode. Match the existing Paystack TEST references and amounts against the application payment records. Reconcile any outstanding references or refunds before replacing the TEST key. Confirm the hosted webhook response and the corresponding application event and entitlement records independently of the browser return.
2. Export or record the TEST acceptance evidence before revoking tester approval. Revoke active approvals using the maintenance procedure above and keep the history. The database entitlement gate checks active tester approval independently of the application mode, so changing Hostinger variables alone does not retire TEST access. Verify that an existing genuine subscription still grants access and a TEST-only account loses access.
3. Apply the LIVE environment column above with checkout still disabled. Keep the current production Supabase configuration and the verified Resend sender, server key and scheduler secret. Keep the protected scheduler on the same URL. Clear the TEST-only checkout allowlist and disable hosted TEST opt-in after reconciliation.
4. Confirm Paystack has activated the Ghana merchant account and enabled both channels. Register the documented webhook URL in LIVE mode. This integration verifies the raw body using the X-Paystack-Signature header and the LIVE API secret when PAYSTACK_WEBHOOK_SECRET is unset. Keep the dedicated Paystack-Signature credential separate from this existing verifier.
5. With checkout disabled, verify ordinary account access, LIVE-only student history, administrator revenue and scheduler health. Enable new LIVE checkout only after owner approval. Disable just PAYSTACK_CHECKOUT_ENABLED to pause new payments without interrupting LIVE verification or delivery for existing references.

The official InlineJS access-code flow handles Mobile Money provider and phone entry in Paystack. The separate Charge API accepts these values but would change the payment flow. Card details remain within Paystack.
