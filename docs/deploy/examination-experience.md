# Examination experience release

Applies three migrations, in this order, to a database that already has 179.

| Order | File in `supabase/migrations` | SHA-256 (LF line endings) |
| --- | --- | --- |
| 1 | `20261229120000_180_examination_experience.sql` | `36ecbc47c97b7da90079803f2d2cd9b6ce554061a4ee7771d78e2c35eb54b62a` |
| 2 | `20261230120000_181_private_manual_marks.sql` | `654ba0815ab92c7746a9da292400c64a9b0d8b6f0ea94ed9f8e0c416261efdd6` |
| 3 | `20261231120000_182_exam_request_limits.sql` | `44194c18a9b135e97c849778f97c32e15d8166a11b427e4be8df8d17f4c85cad` |

- **180** adds alternative objective sets, standalone components, the performance trend and frozen marking context. It adds columns, functions and triggers and rewrites no existing rows. It cannot be run twice: a second run stops with an error and changes nothing.
- **181** keeps a paper private while it holds a teacher's draft mark or comment, until a teacher selects **Finalise marks**. It replaces four functions, adds one and changes no rows. It can be run again safely.
- **182** limits rapid exam starts and repeated submissions. It replaces four functions, adds two, one trigger and one small table, and changes no rows. It can be run again safely.

Do not deploy the application before all three migrations. Starting an examination calls a function added by 180.

## Before you start

1. Confirm the commit to release and that both GitHub workflows passed on it.
2. Take a restorable Supabase backup. Note the currently deployed application commit.
3. Run `docs/deploy/180-182-check.sql` in the Supabase SQL editor. It is read only. Every item must say `ready for release`, and history `20261228120000` must say `recorded`. If any item says `STOP`, do not continue.
4. Check the checksums above against the files you will apply.

## Release

1. Pause the marking schedule in Hostinger. Wait two minutes for a running pass to finish.
2. Apply 180, 181, then 182, through the established Supabase migration workflow, so that both are recorded in the migration history.
3. Run `docs/deploy/180-182-check.sql` again. Every item must say `released`.
4. Deploy the reviewed application commit.
5. Sign in as a student and as an administrator. Open Exams, start and submit a short restricted test paper, and open Theory marking.
6. Resume **one** marking schedule. Watch the next few passes.
7. Configure alternative objective sets only after these checks pass.

After 181, papers where a teacher has already entered marks wait for Finalise. The check in step 3 counts them. Tell the markers before the release.

## Request limits

The limits apply to each signed-in student, in the database, so they also cover calls made outside the website.

| Action | Limit for one student |
| --- | --- |
| Starting any past paper, mock, practice or revision activity | 10 in 5 minutes, 40 in an hour, 150 in 24 hours |
| Submitting again when nothing is left to submit | 20 in 5 minutes |

These are never limited: saving answers, timers, resuming an exam, retrying the same start, moving to the next component of a sitting, and any submission of open work, including when time runs out. Limits clear by themselves. The student sees a message asking them to wait a few minutes.

To change a number, replace `student_limit_attempt_starts` or `student_limit_repeat_submission` in a new migration. Limits by network address belong in Cloudflare. Set those high enough for a school that shares one address.

## Marking worker

Use exactly one schedule, once a minute. Parallel passes are safe for the data, because a job is claimed by one worker, but they make the schedule harder to monitor and pause.

To check there is only one: open hPanel, the Node.js website, then **Advanced → Cron Jobs**. Exactly one entry should call `/api/internal/theory-auto-mark` or `post-theory-auto-mark.mjs`. Also check for a second one in any Vercel, Cloudflare or Supabase `pg_cron` schedule. This repository defines none.

Keep the existing trigger if it is healthy. To use the script, replace that job with one Custom cron entry. Use `* * * * *` and this command, with the real application root, Node binary and private environment file:

```sh
cd '<application-root>' && '<node-binary>' --env-file='<private-cron-env>' scripts/post-theory-auto-mark.mjs
```

The private file holds only `NEXT_PUBLIC_APP_URL` (the HTTPS origin) and `THEORY_AUTO_MARK_SECRET` (the same value as the application). Restrict it to the site account. The script stops after 58 seconds and does not follow redirects or retry. If the site is deployed as a standalone bundle, check that the script is included.

Application settings:

| Variable | Value |
| --- | --- |
| `THEORY_AI_PROVIDER` | `deepseek` in production. `fake` is for local tests only. |
| `DEEPSEEK_API_KEY` | Set on the application only. |
| `THEORY_AI_MODEL` | The approved model. |
| `THEORY_AUTO_MARK_SECRET` | A long random value. The endpoint returns 404 without it. |
| `THEORY_AUTO_MARKING` | `on`. Any other value pauses dispatch and keeps jobs queued. |
| `THEORY_AUTO_DAILY_CAP` | The approved daily limit on answers sent to the provider. |

A healthy pass prints the enabled state and the claimed count. Use the Theory marking queue and the application logs to separate provider rejection, exhausted quota and stale leases. Investigate repeated failures before you authorise another attempt. The schedule never resends an answer that was already sent to the provider.

## Rollback

Start with the application. Return to the noted commit and pause the marking schedule. The previous application works with 180, 181 and 182 in place, so the database normally needs no change. Leave alternative objective sets unconfigured while the previous application is live: it cannot start a paper that uses them.

If 182 must be removed, run `docs/deploy/182-rollback.sql`. It restores the four earlier functions and removes the limits. It changes no student work.

If 181 itself must be removed, run `docs/deploy/181-rollback.sql`. It restores the four earlier functions, changes no rows and removes the 181 history entry. After that, saving a teacher's last draft mark publishes the paper again.

Do not reverse 180 by hand. If it must be removed, restore the backup in a maintenance window, with a plan to keep submissions made after the backup.

## Acceptance

- Open Exams and Progress at phone, tablet and desktop widths in each language and both themes. Check keyboard sorting, primary actions, filters and that the results badge clears after opening results.
- Import an approved synthetic Literature paper with repeated numbers and explicit alternatives. Confirm the ranges on the draft, publish, choose one set, and check the count, navigation and score after resuming.
- Type across nested subparts, refresh while saving and reconnect after a failure. Replace an optional choice, then submit. Check that deadlines do not change.
- Submit scheme, model-answer and provisional responses, including mixed papers and partial and blank answers.
- Enter a teacher mark and a comment on one question. Let automatic marking finish the rest. Confirm that the student sees no result until Finalise.
