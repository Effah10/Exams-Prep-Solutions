# Examination experience release

## Approval and rollout

1. Confirm the exact branch commit and verify that both fresh replay and upgrade from migration 179 pass on disposable infrastructure. Complete the authenticated browser acceptance below. Keep this release on hold while either gate is open.
2. Take a restorable Supabase backup. Record the deployed application revision, the active worker schedule and migration history. Verify migration 179 is recorded and migration 180 is pending. Compare the SHA-256 of migration 180 with the reviewed Git blob before applying it.
3. With owner approval, pause the existing worker schedule and apply migration 180 once through the established Supabase migration workflow. It adds metadata and functions without rewriting attempts. Keep alternative sets unconfigured during the application rollout so the previous client can still start papers.
4. Deploy the reviewed application revision. Verify student/admin access and the existing examination catalogue before configuring alternative sets. Resume exactly one worker schedule. Observe job outcomes and test release with restricted synthetic accounts.
5. If application acceptance fails, pause marking and restore the previous application revision. Leave the additive SQL in place while investigating. If alternative sets were activated or a database rollback is required, coordinate a maintenance window and restore or forward-fix with a reviewed plan that preserves submissions made after the backup.

## Hostinger schedule

Keep the existing one-minute trigger if it is healthy. To use the script, replace that job with **one** Custom cron entry for the Node.js site. Use `* * * * *` and the command below. Supply the actual application root, Node binary and absolute private environment file paths from the hosting account.

```sh
cd '<application-root>' && '<node-binary>' --env-file='<private-cron-env>' scripts/post-theory-auto-mark.mjs
```

The private file contains `NEXT_PUBLIC_APP_URL` and `THEORY_AUTO_MARK_SECRET`. Use the HTTPS application origin and the value already configured on the application. Restrict access to the site account. If the scheduler already injects both variables, omit `--env-file`. Keep `DEEPSEEK_API_KEY`, `THEORY_AI_PROVIDER=deepseek`, `THEORY_AI_MODEL`, `THEORY_AUTO_MARKING=on` and the approved budget settings on the application. The script times out after 58 seconds and does not follow redirects or retry. Verify the deployed artifact includes the script when using a standalone bundle.

Healthy invocations report the enabled state and claimed count. Use the Theory marking queue and worker logs to distinguish provider rejection, exhausted quota, stale leases and results awaiting moderation. Investigate repeated failures before authorising a redispatch. The scheduler never resubmits a dispatched operation.

## Acceptance

- Open Exams and Progress at phone, tablet and desktop widths in each locale and both themes. Check keyboard sort, compact metadata, aligned primary actions, date/subject/kind filters and badge clearing after opening results.
- Use the isolated English fixtures to exercise 2016 and 2017 progression, 2018 creation and import, standalone drafts without country, persisted component identities, custom association, and publication. Confirm import counts after bulk save and reopen the instructions summary.
- Import an approved synthetic Literature paper with repeated numbers, separate extracts and explicit alternatives. Confirm position ranges on the draft, publish, choose one set and verify the selected count, navigation and scoring after resuming.
- Type across nested subparts, refresh while saving, reconnect after a failure, replace an optional choice by deselecting it and selecting its replacement, then submit. Check required answers, preservation of explicit blanks and unchanged server deadlines.
- Submit synthetic scheme, model-answer and provisional responses. Confirm marking dispatch and release, including mixed examinations, partial and blank scores, pending-to-ready transitions, protected feedback, duplicate protection and a manual moderation case. Review the existing historical results.
