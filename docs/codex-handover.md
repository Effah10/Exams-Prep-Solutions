# Codex local handover

Reviewed: 2026-10-08  
Baseline: `main` at `5f3f083` (`origin/main` at the same commit)  
Scope: local review and baseline repair. No remote connection, SQL, account change, deployment, or commit was performed.

## Next.js and Zod security patch (24 October 2026)

Hostinger’s scan of the deployed site reported Next.js 16.3.8: GHSA-673q-mjm6-r5xr, GHSA-2464-fhr4-w9xw, and CVE-2026-94482 (GHSA-p3m5-59mp-jv5r). The official 14 October 2026 advisory fixes those in 16.4.1. 16.4.2 and 16.4.3 are later bug-fix releases on that line and do not add another security advisory. The patched tree uses Next 16.4.3, `eslint-config-next` 16.4.3, React and React DOM 19.2.8, and `sharp` 0.35.5. Next 16.4.3 requires `sharp` `^0.35.5`, and that is the copy it loads.

GitHub advisory GHSA-mrhx-c7xc-m3w5 (CVE-2023-54404) covers Zod through 4.6.5. The patched release is 4.6.6. It checks `.max()`, `.length()`, and `.size()` before parsing collection elements. 4.6.7 is newer and is not required by that advisory, so the pin is exact `zod` 4.6.6. The maintainer states that a collection with no size bound still validates every element. `npm audit` no longer reports Zod, and that does not make an unbounded schema safe.

GitHub `main` is the deployment branch. Hostinger has completed `a31eb1a` (“Patch Next.js 16.4.3 and Zod 4.6.6.”), parent `c18051c`, and that deployment is Current. The panel runtime is Node.js 22.x. The 24 October scan reports no vulnerabilities. Student login and the student dashboard were checked on that release. The commit changes only `package.json` and `package-lock.json`. Do not use Auto-fix, and do not redeploy Next 16.3.8 or Zod 4.6.4.

Local `main` is merge `3547404`, “Merge the live Next.js and Zod security release.” Its parents are `628330b` (AI TUTOR PHASE 3) and `a31eb1a`. The branch is two commits ahead of `origin/main`. The proposed release is that history plus the uncommitted tutor, query-expansion, embedding, and PDF files, in one release. Do not make a separate PDF-only release. Do not push until that release is accepted. Migrations 053–066 were not edited. The accepted tutor screen is unchanged. Embeddings stay disabled. Student tutor access stays disabled. Query expansion is included and stays off only when `TUTOR_QUERY_EXPANSION` is unset; the owner’s successful test used `TUTOR_QUERY_EXPANSION=on`.

This machine’s Node.js is 24.19.0, and that runtime ran the typecheck, tests, lint, and production build. The production server was then started with Node.js 22.23.4, the same major line Hostinger is running. `@supabase/supabase-js` requires `>=22.0.0`. Next and `sharp` require `>=20.9.0`. Node.js 22.23.4 satisfies both, and the PDF render on that server loaded `@napi-rs/canvas`. Node.js 20 does not satisfy Supabase. Leave the Hostinger setting on 22. The PDF fix below is local and is not deployed.

On the working tree after the font-path change: `tsc` passed, tests passed 517 with 515 passed, 2 skipped, and 0 failed, lint passed with the existing unused `previewCalls` warning and 0 errors, and `npm run build` passed on Next.js 16.4.3 (webpack). The earlier clean security checkout passed 486 tests with 3 skipped. `i18n:check` had already passed 4406 keys across 3 locales, and this change does not touch message files. `npm audit` on the security release reported no vulnerabilities. An unbounded Zod collection still validates every element; the audit result does not make that schema safe.

### PDF font path in the production bundle

The production bundler rewrites `require.resolve("pdfjs-dist/package.json")` into a numeric module id, and `pathToFileURL` then throws `ERR_INVALID_ARG_TYPE`. pdf.js on Node also reads each standard font with `fs.readFile(directory + filename)`, so a `file://` URL does not open the font and the page comes back as a blank PNG. `src/lib/tutor/knowledge/pdf-standard-fonts.ts` joins `process.cwd()` with `node_modules/pdfjs-dist/standard_fonts`, checks that `LiberationSans-Regular.ttf` is present, and returns that directory with a trailing separator. `pdf-page.ts` and `pdf-extract.ts` use that path. `next.config.ts` keeps `pdfjs-dist` and `@napi-rs/canvas` external and traces `pdfjs-dist/standard_fonts/**/*` into the admin preview route, the fixture routes, and the tutor source pages. Each of those production traces contains 16 font files. The built server code contains `path.join(process.cwd(), "node_modules", "pdfjs-dist", "standard_fonts")` and does not contain `pathToFileURL` of a number.

Checked on the Node.js 22.23.4 production server (`next start`, Next.js 16.4.3, `EPS_ALLOW_DEV_FIXTURES=1`) with the synthetic fixture only:

- `GET /api/dev/tutor-pdf-extract` returned 200 and the text contained “Fixture original page 1” and “Fixture original page 2”.
- `GET /api/dev/tutor-pdf-extract?case=malformed` returned `{"ok":false,"code":"malformed"}`.
- `GET /api/dev/tutor-pdf-extract?case=range` returned `{"ok":false,"code":"range"}` for pages 5–9 of the two-page fixture.
- `GET /api/dev/tutor-pdf-page/1` returned 200 `image/png`, 9,247 bytes, PNG magic `89504e47`, with black pixels.
- `GET /api/dev/tutor-pdf-page/2` returned 200 `image/png`, 9,449 bytes, a different checksum, with black pixels.
- Pages `3`, `0`, and `no` returned 404.
- `GET /api/admin/tutor-pdf-page/11111111-1111-4111-8111-111111111111/1` with no session returned 401 before a page was considered.
- An id that is not a UUID returned 404.
- The built admin route still contains `TUTOR_FORBIDDEN`. Ask at `/admin/tutor-answer` requires `content.edit`. PDF preview keeps the existing `content.view` check in `admin_locate_tutor_pdf` and `admin_read_tutor_pdf_bytes`. An admin with `content.view` can open a page. An admin without `content.view` receives 403 when the database returns `TUTOR_FORBIDDEN`. That 403 was not requested with a signed-in session. The permissions were not changed.

The page test now requires the two rendered fixture pages to differ, so a blank image fails the source test as well. The production-server results above are the check that matters, because the original failure appeared only after webpack bundled the code. This fix is part of the proposed release and is not deployed. The live site remains `a31eb1a`.

The proposed release was checked again on 24 October 2026: `i18n:check` passed 4406 keys across 3 locales, tests passed 517 with 515 passed, 2 skipped, and 0 failed, and `npm run build` passed on Next.js 16.4.3. With `EPS_ALLOW_DEV_FIXTURES` unset, the Node.js 22.23.4 production server returned the not-found screen for `/dev/admin-tutor-answer`, `/dev/student-dashboard`, `/dev/student-practice/session`, and `/dev/student-help`, and HTTP 404 for both `/api/dev` PDF routes. The document status for those pages is 200 because the root layout streams before `notFound()`; the response is the not-found template and does not contain fixture content. `/student/ai-tutor` has no page and redirected to `/login`. `/admin/tutor-answer` redirected to `/admin/login`. Do not set `EPS_ALLOW_DEV_FIXTURES` on Hostinger.

## Teaching content readiness (24 October 2026)

This stage inspects local files only. No application code was changed. The original curriculum, exam, and fixture files were not edited. Two blank templates were added under `local-documents/teaching-pilot/`. Nothing was uploaded, approved, queried with a paid model, committed, or deployed. Migrations 053–067 stay applied and immutable. Student access stays `allowlist`. Embeddings stay off. The accepted tutor screen, password recovery, 12-character creation rule, quotas, and DeepSeek query expansion stay as they are.

No genuine teaching explanation is on this machine for English Language, Mathematics, Integrated Science, or Social Studies. A syllabus is not a teaching note. General Science is not Integrated Science. An exam paper and its answer key are not tutor passages. The synthetic plant note stays a controlled fixture.

### What is on disk

The four curriculum PDFs are gitignored. A read-only pass on 24 October 2026 counted pages and phrases. It did not change the files. “Integrated science”, “worked example”, “suggested answer”, and “answer key” occur on zero pages of all four. Learning indicators and content standards begin at PDF page 9. That is syllabus structure.

| File | Bytes | SHA-256 | Pages | What it is | Suitability for the tutor |
| --- | ---: | --- | ---: | --- | --- |
| `English-Language-Curriculum.pdf` | 2,944,948 | `a80c914ba06e532d6352ead6fb85dd22477e44678c041fd26081648c8f587ee1` | 217 | Republic of Ghana, Ministry of Education, NaCCA. English Language. Curriculum for Secondary Education (SHS 1–3). September 2023. Adobe InDesign. Page 2 has no selectable text. Page 3 also contains Physical and Health Education, Basic 7–10, and September 2020. | Syllabus objectives only. Stage later as `syllabus_objective`, one reviewed range at a time. Not a teaching explanation. |
| `Mathematics-Curriculum.pdf` | 7,844,946 | `6c0b53dc3c8b58a0743e3c9883578291f2b01d6f6072e352014f30eb4c6c2cfa` | 385 | Same NaCCA SHS 1–3 series, Mathematics, September 2023. Replaced on this disk on 22 October 2026. The older extraction report describes a different 259-page JHS file and is not this file. Page 2 has no selectable text. Diagrams on later pages are not in the text. | Syllabus objectives only. The stored admin range, if still present, is this syllabus, not a teaching note. |
| `GENERAL-SCIENCE-Curriculum.pdf` | 2,098,363 | `0cf66119eab18ff75641f8c5e8223df0465b7441cfe8e70fb24ebca40799445e` | 118 | Same series, titled General Science, September 2023. The words “integrated science” are absent. | Syllabus objectives for General Science. Do not classify it as Integrated Science. |
| `Social-Studies-Curriculum.pdf` | 2,101,106 | `b7a09ce044f9cdb04f9253d86b99892e3c47ed3501d4a57c5866391dd9bf4c80` | 113 | Same series, Social Studies, September 2023. | Syllabus objectives only. |

`local-documents/math-pages/` holds renders and extraction notes for Mathematics curriculum pages. Those are inspection artefacts of the syllabus PDF. `local-documents/tutor-answer/models/` holds an unused local embedding model. It is not teaching content. `local-documents/tutor-answer/synthetic-plant-teaching.txt` is the synthetic fixture already used by the allowlisted pilot. It is not one of the four subjects.

`scripts/local-docx-extract/out/` is gitignored and holds exam extracts, not source-desk files. `WASSCE-2022.md` is WASSCE 2022 Social Studies Paper 1, an objective paper, with answer candidates. The 2022 theory extract and the 2025 objectives-and-theory extract do not record a subject in their paper details. Both contain suggested answers. None of these extracts is a teaching explanation, and none should be staged as tutor text. The original Word files are not in the repository.

The question-import notes in `docs/question-import/` describe how exam items become question-bank drafts. That path is separate from `/admin/tutor-sources`. An explanation printed under an objective item is still part of the exam paper. It does not become a tutor passage.

### Teaching pilot

There is no topic with a genuine teaching explanation, so no reviewable import was prepared and no expected page reference was invented. Two blank files were added under `local-documents/teaching-pilot/`, which stays outside Git:

- `teaching-note-template.txt` — one reusable note. Every bracket is a placeholder.
- `quality-check-template.txt` — five questions to fill in only after a real section and its pages are known.

### What to supply

For each subject, supply one teaching explanation that a person can cite:

1. English Language, Mathematics, Integrated Science, and Social Studies, as four separate files. Use those names. Do not send the General Science syllabus as Integrated Science.
2. A textbook section, teacher note, or other explanation of one topic. A NaCCA curriculum, a WASSCE paper, a marking scheme, and the synthetic plant note do not qualify.
3. UTF-8 `.txt` or `.md`, or a PDF with selectable text. Copy the blank template and replace the placeholders. Put `--- page N ---` on the printed page, not a guessed number. A PDF page label remains the file position.
4. On the source desk, set country GH, curriculum `wassce`, level `shs`, language English, the matching subject, material type Teaching explanation, the printed title, the publisher, and a provenance sentence. Leave tables, diagrams, and missing words marked. Do not approve the draft in this workspace.
5. A syllabus may be staged later as its own source with material type Syllabus objective. It stays context. It does not answer a student question.

### Checks after a manual approval

Retrieval and answer quality stay separate. No paid call was run for this stage.

- On the source desk, Test source search uses saved scope and does not call a model. A direct question should show the approved section and its stored pages. The same question under another subject must not show that section. Record both results.
- A paraphrase that shares no stored word can miss lexical retrieval. That miss is a retrieval result. Query expansion is a later, separate check and was not run here.
- `evaluateTutorAnswerQuality` in `src/lib/tutor/answer/quality-eval.ts` already exercises a direct question, a paraphrase, an unsupported question, a wrong scope, and a syllabus-only case against the synthetic fixture and a fake provider. It does not read these four subjects and it does not produce a pass for them. The paid function stays unused unless someone later passes its confirm token on purpose.
- After approval, ask the allowlisted student one direct question, one paraphrase, one explanation question, one unsupported question, and the direct question again in a different subject. An unsupported or wrong-subject question should stay on the information card. Write the returned section and pages into `quality-check-template.txt`. Do not mark a result passed before that answer is seen.

### Next admin action

| Subject | Available | Missing | Next action |
| --- | --- | --- | --- |
| English Language | NaCCA SHS 1–3 syllabus, September 2023 | A teaching explanation of one topic | Send one note from the blank template. Stage it as a teaching explanation. Do not approve the syllabus as that note. |
| Mathematics | Same syllabus series, September 2023, 385 pages | A teaching explanation of one topic | Same. Keep the stored syllabus range as a syllabus if it is approved at all. |
| Integrated Science | No file under this name | The subject’s own teaching explanation | Do not upload `GENERAL-SCIENCE-Curriculum.pdf` under Integrated Science. |
| Social Studies | NaCCA SHS 1–3 syllabus, plus gitignored WASSCE extracts with answers | A teaching explanation of one topic | Stage a teaching note. Leave the exam extracts out of the tutor. |

The synthetic plant note remains available only while `STUDENT_TUTOR_PILOT=allowlist`. It is not the content pilot for these four subjects.

## Automatic theory marking (25 October 2026; simplified enable path 28 October 2026)

Students submit first. Eligible typed answers are marked from an enabled guide and released without a teacher clicking Accept or Finalise. The marking screen remains for exceptions and for questions that are not set up for automatic marking. Manual scoring is unchanged. The tutor is unchanged.

**28 October 2026 local simplify (not hosted):** Migration `20261028120000_069_theory_auto_reference_enable.sql` adds reference-answer mode, enable-from-bank / bulk enable, bulk enqueue for existing unmarked submissions, and default policy `theory_auto_default_policy_v1`. Admin screens show Active / Paused / Setup required only (Hostinger/env/cron copy stays in `docs/theory-ai-marking-pilot.md`). Mark inputs stay hidden until **Mark manually**. Migrations 053–068 stay immutable. No hosted SQL, commit, push, deploy, or paid provider call in this stage.

What is implemented locally:

- `THEORY_AUTO_MARKING` defaults off. It is separate from `TUTOR_AI_PROVIDER`. DeepSeek is used only when `THEORY_AI_PROVIDER=deepseek` as well. An API key alone enables nothing.
- An admin with `assessments.mark` approves a typed guide through `admin_approve_theory_auto_guide`. The form is on the existing theory marking screen and, for a theory question, under the question editor. There is no new sidebar page. The call must include the question revision and the existing guide revision that were shown. Reading the live question during the call is not enough. A stale question revision, or a second approval that does not name the guide revision just saved, is refused with `AUTO_MARK_STALE` and does not replace the saved guide. The allocations must equal the maximum. Diagrams, handwriting, and attachments cannot be enabled. `admin_read_theory_auto_guide` and `admin_read_theory_auto_guides` return the question, its allocations, any imported points, and the guide revision on screen. Imported points fill the form only when every point has text and positive marks and each part already adds up to its allocation. Partial-credit rules stay empty until the admin types them. A partial import is shown as a reference and is not approved. `admin_disable_theory_auto_guide` clears approval for future submissions. Existing jobs and their frozen guides stay. A stale disable is refused and does not change the saved guide.
- Saving a theory submission also saves a job. The provider is not called in that request. The job freezes the guide revision, the question text, the question version, and the scoring rules. Approval is bound to that question revision. A later edit of the question invalidates the guide for new submissions. A later guide edit does not change a job that already exists.
- The queue is `theory_auto_jobs` in migration `20261025120000_068_theory_auto_marking.sql`. Each provider attempt is a separate row in `theory_auto_operations`. Dispatch, completion and a recovered result must name that operation. A late result from an earlier operation is refused. The earlier row keeps its provider, model, time, usage and uncertainty. That migration remains unapplied on the hosted project. It was applied only on the local isolated stack used for the walkthrough below. 053–067 were not edited. There is no in-memory queue.
- A worker claims with `FOR UPDATE SKIP LOCKED` and a two-minute lease. `theory_auto_mark_dispatched` checks that lease, waits for the shared daily-cap lock, then checks the lease time again. An expired lease is not sent. The daily cap counts every dispatched operation, including unknown outcomes and authorised retries. Resetting a job does not delete that usage. `theory_auto_recover_leases` updates an expired dispatched job and its current operation to `unknown` in the same transaction and keeps the uncertainty reason `lease_expired_after_dispatch`. It is not dispatched again. Saving a known result is retried. The same result is accepted again, including after automatic finalisation, without a second audit or another provider call. A different result is refused. On a paper that is still in progress, a successful operation is not changed by a later unknown or confirmed failure. A teacher’s mark on one question does not block automatic completion of another. When a result meets a manual draft, the payload is stored on the operation and that job becomes `needs_review` with reason `manual_intervention`. The teacher’s mark stays. A partial draft does not count as a released question. Finalisation uses the same lock order as manual marking: the attempt, then the assessment, then the job.
- The six-run cap is the older suggestion table only. It counts `theory_ai_marking_runs` for one `attempt_question_id`, which is one student’s answer, not the shared question. Automatic marking does not use it. The suggestion path no longer abandons a pending run after three minutes. An admin can record one audited decision, `authorise_theory_suggestion_retry`, before another suggestion is sent.
- The database recomputes the awarded total and the maximum from the frozen guide. Unknown criteria, missing criteria, duplicate criteria, non-numeric values, more than two decimal places, scores outside a criterion, and node totals that disagree are rejected. They are not clamped or rounded into a valid score, and they are not stored as zero. A technical failure is not stored as zero.
- When every selected answer is released, the existing assessment is finalised and the student sees the overall score from the assessment, including a later manual correction. Until then the results page shows Marking in progress, a real waiting count, Partial result, or Result pending review. Polling is every 8 seconds, at most 8 times, and it stops when the page is hidden or processing has finished. Check again loads the same state once. Students do not see the guide or provider diagnostics. Theory marks are not written to Academic Rank. This path does not write `ai_usage_logs`.
- Cost control: the rollout switch, per-question approval, one dispatch per operation, the daily cap, and a bounded batch. There is no separate student allowance for theory marking. The default scheduled request handles 20 answers, four at a time, and returns within 45 seconds. On this machine the fake provider was fast enough for all 20 to fit in that budget. 50 students with five answers each is 250 answers, which is 13 scheduled requests, about 13 minutes if the schedule runs once a minute. That measurement is the fake provider only. It is not a DeepSeek latency and it is not a Hostinger capacity test.

Hostinger has no resident worker and no always-on process. Use hPanel → Advanced → Cron Jobs on the Node.js website (available for Node.js sites since 8 October 2026). Prefer `curl` to `POST https://examsprepsolutions.com/api/internal/theory-auto-mark` with header `x-theory-auto-secret` every minute. Store the canonical secret in Hostinger website env as `THEORY_AUTO_MARK_SECRET`; paste the same value into the cron header (cron does not inject website env into curl). **Keep `THEORY_AUTO_MARKING` unset while applying migration 068 and while deploying the app.** Set `THEORY_AUTO_MARK_SECRET`, `THEORY_AI_PROVIDER=deepseek`, and `THEORY_AUTO_DAILY_CAP=5` first; confirm cron returns `{"claimed":0,"enabled":false}`; only then set `THEORY_AUTO_MARKING=on` for a controlled test. Optional later: `THEORY_AUTO_BATCH_LIMIT` (1–40, default 20), `THEORY_AUTO_CONCURRENCY` (1–4, default 4), `THEORY_AUTO_REQUEST_BUDGET_MS` (5000–55000, default 45000). To pause without deleting jobs, unset `THEORY_AUTO_MARKING`. Full order, verification SQL, DeepSeek 10/10 and 5/10 local results, and the `tutor_pdf_extraction_seal` grant check are in `docs/theory-ai-marking-pilot.md` under “Release preparation (27 October 2026)”. This stage did not change the host.

The form shows whether automatic marking is configured, needs approval again, is not configured, or is not available for the question. Approving a guide does not turn the global rollout switch on. `AUTO_MARK_STALE` keeps the typed draft and blocks another approval until the admin reloads and reviews the revision now on screen. The server actions are `loadTheoryAutoGuideAction`, `loadTheoryAutoGuides`, `approveTheoryAutoGuideAction`, and `disableTheoryAutoGuideAction`. Each one checks `assessments.mark` again before the database call.

What remains: migration 068 is not applied on the hosted project. Local DeepSeek under the approved capabilities guide scored **10/10** and **5/10** on attempts `3845a4a9-168b-41ca-a6b7-de61d1b18818` and `848589f0-7540-48ad-972a-f81b0cb6c199` — those two examples only, not every subject. No teacher-marked comparison set has been reviewed for a wide rollout, so hosted `THEORY_AUTO_MARKING` stays off until migration, deploy, cron and a controlled cap-5 test are ready in that order. The provider is not exactly-once; our side will not send a second request for the same operation unless an admin explicitly allows one new attempt from the exceptions list. That action is audited.

Controlled application walkthrough, completed 27 October 2026 on an isolated local stack only:

Docker Desktop and Supabase CLI `2.122.0` were available after the Windows restart. `supabase/config.toml` was remapped to API `55421` and DB `55422` because Hyper-V reserved the default `5432x` range. Storage stayed on. `[auth.email] enable_signup=true` was required for this CLI so the email provider could create synthetic users; public signup stayed closed with `[auth] enable_signup=false`. Project id `eps-local-isolated`. Migrations through `20261025120000_068_theory_auto_marking.sql` were applied only there (`20261024120000` and `20261025120000` present in that stack’s `schema_migrations`). Hosted project `poykjcgbbjgbvzacyemm` was not migrated. `.env.local` still points at the hosted URL and was not edited. The Next process used shell environment overrides only: local API URL, local keys from `supabase status`, `THEORY_AUTO_MARKING=on`, `THEORY_AI_PROVIDER=fake`, and `THEORY_AUTO_MARK_SECRET=local-synthetic-theory-auto`. No DeepSeek call was made.

Seed helpers live under `scripts/local-supabase-walkthrough/` (`seed.mjs`, `seed-extra.mjs`, `start-local.ps1`). Synthetic accounts: `local-marker@synthetic.test` and `local-student@synthetic.test`. Papers: Synthetic local theory paper, Synthetic partial-credit paper, Synthetic missing-guide paper.

Observed on the real screens against that stack:

1. Admin approved the typed guide. Status showed configured.
2. Student submitted a full answer. Results showed Marking in progress. Worker POST returned `claimed:1`. Reload showed Assessed 4/4 with synthetic feedback. Provider `fake` / `fake-theory-auto`.
3. Partial answer `hospitals` released Assessed 2/4 (50%). Job result awarded criterion 1 only.
4. Missing-guide paper released Result pending review immediately. Job status `needs_review`, reason `missing_or_unapproved_guide`. Admin queue showed Needs a teacher / No approved marking guide. Manual mark 3/4 was finalised by Local Marker.
5. After editing the guided question text, the marking form showed Needs approval again / The question changed after this guide was approved. A concurrent SQL approval then made the open form’s Approve raise the stale alert and offer Reload and review. Reload loaded `clinic shortage` and restored Automatic marking is configured.
6. Theory results stayed off Academic Rank. No `ai_usage_logs` writes for this path. Local Next and `supabase stop` were used after the walkthrough; hosted Auth and accounts were unchanged.

`/dev/admin-theory-marking` and `/dev/student-theory` remain visual fixtures only. `scripts/local-068-theory-auto-verify/run.mjs` remains a direct SQL replay. Neither replaces the Auth/PostgREST walkthrough above.

**Checks, 25 October 2026.** The guide-draft unit tests passed 2. The automatic-marking unit tests passed 11. `node scripts/local-068-theory-auto-verify/run.mjs` passed 33/33 on disposable Postgres. The added check turns automatic marking off after a submission: the frozen job stays queued, a stale disable raises `AUTO_MARK_STALE`, and a later submission is `needs_review` with `missing_or_unapproved_guide`. That script is a direct SQL replay. It is not Auth, PostgREST, or the student screen. `i18n:check` passed 4581 keys across 3 locales. `npx tsc --noEmit` passed. Lint on the touched files passed. `npm run build` passed with the existing harness-db warning. The development server was started only to open the fixture and was then stopped. No paid call, hosted change, real student submission, commit, push, or deployment was made.

The earlier four database checks remain inside that 33/33 run: a successful answer on an unfinished paper stays successful after a later unknown and a later failure; a stale question revision and a concurrent guide approval are refused without replacing the saved guide; dispatch refuses a lease that expires while it waits for the cap lock, and recovery marks both the job and its current operation unknown; a manual draft on one question leaves the other answer automatic, and the manual question keeps the AI payload in `needs_review`.

**Fixture browser check, 25 October 2026.** This used `/dev/admin-theory-marking` and did not call the database or a provider. In French, empty partial-credit rules blocked approval, changing one criterion from 3 to 1 showed 8 of 10 and blocked approval, and restoring 10 of 10 set the fixture status to configured and revealed the stop button. A stale approval kept the typed alternative `steam` and the partial-credit text, disabled Approve, and offered Reload and review. After reload those entries were still there and Approve was available again. English in dark mode showed “Not available for this question” and the separate rollout sentence. At a 390px width the criterion fields used one column and the form did not overflow. Italian rendered the same form, including “Serve una nuova approvazione” and “Disattiva per le consegne future”. Turning the fixture guide off changed the status to “Needs approval again” and showed “Automatic marking is off for future submissions. Submitted work keeps its saved guide.” The entered criteria stayed. A Next.js hydration notice in `src/components/admin/admin-shell.tsx` was already present and did not block the form.

## Password reset completion and tutor states (local, 24 October 2026)

GitHub `main` includes `289dfba` (“Finish password recovery, the creation checklist, and tutor unavailable states.”). Hosted Auth settings were not changed. No recovery email was sent, and no paid tutor call was made. Migrations 053–067 stay applied and immutable.

The owner completed a real password reset on the PJ student account. The new password was saved and later signed the student in. After Next, the reset page showed the missing, expired, or already-used message because the successful update signed out and cleared the recovery intent, then the page treated that consumed session as a failed link. A short `eps_password_updated` cookie now keeps the success state. It stores only `student` or `admin`, lasts 120 seconds, is httpOnly and SameSite=Lax, and is Secure in production. The reset action signs out the recovery session and clears the recovery intent before the browser leaves the reset page. Login and admin login only read the page. They do not set cookies or sign anyone out. Visiting `?notice=passwordUpdated` shows the sentence and does not authenticate anyone or change another password. `/auth/password-updated` clears the completion cookie and redirects to the matching login. It does not sign a normal session out. A new recovery session, or an address that carries its own code, token, or error, is not shown as that success. After the server confirms the update, the page says “Password updated. Sign in with your new password.”, replaces history through that route, and keeps a Sign in button. A second submit returns the same success without calling the password update again. A reset that never succeeds still shows the missing, expired, or reused-link error. Email-link prefetch protection is unchanged.

New passwords use one composition rule: at least 12 Unicode characters, one uppercase ASCII letter, one lowercase ASCII letter, one digit, one symbol from the Supabase password-security set (!@#$%^&*()_+-=[]{};'\:"|<>?,./`~), and a matching confirmation. A green tick is not a strength rating. Login still accepts the password already stored on the account. Spaces are kept. Supabase Auth rejects a password when Go's `len(password)` exceeds 72. That length is UTF-8 bytes, while Auth's own error text says “characters”. The app rejects the same byte length and does not label it as 72 characters. Hosted Auth was not changed and does not yet match this rule. The owner confirmed a real reset on 24 October 2026: the success message, the login redirect, and sign-in with the new password all worked before this length was set to 12.

Manual Auth settings, when the owner chooses to align them: Authentication, Sign In / Providers, Email, Password. Set the minimum length to 12. Require each of these sets: `abcdefghijklmnopqrstuvwxyz`, `ABCDEFGHIJKLMNOPQRSTUVWXYZ`, `0123456789`, and the symbol set above. Auth counts that minimum with bytes, so a 12-character Unicode password is already longer than 12 bytes. Leaked-password protection uses Have I Been Pwned and the Auth documentation says it is available on the Pro plan and above. This project's plan was not checked, so do not assume it is available. Turning the hosted rules on can make Auth report `WeakPasswordError` when an existing password is used to sign in. The Auth documentation says that sign-in still completes and the password is reported as weak. Do not enable those hosted settings until that behaviour is accepted.

Students outside the pilot now see Coming soon and Back to dashboard, including a student with no active plan. View plans appears only when the student is in the pilot and has no active entitlement. A question with no approved teaching note stays on the selected subject and is shown as information, without the AI generated badge or the source-check notice.

The owner’s later check reached `/login?notice=passwordUpdated` and the page crashed because login rendering called `clearRecoveryIntent`. That cookie write is gone. Login and admin login stay read-only. The completion route clears the cookie and redirects. A notice address does not sign a normal session out.

The recovery helper tests are mocked. They do not send email. The owner’s PJ walkthrough remains the real email recovery evidence. A request test, run with `PASSWORD_PAGE_BASE_URL` against the development server and again against `next start`, loaded the student and admin login notice pages, refreshed the notice, opened a missing and an expired reset address, and followed the completion route with no cookie, a student cookie, an admin cookie, and a forged cookie. The plain login page has no password checklist. A browser check on the registration form confirmed the live ticks, a matching confirmation, an accented letter that does not count as ASCII uppercase, the “too long to save” row, and show/hide. French, a 390px width, and the dark green tick were checked in the browser. English and Italian use the same keys.

**Checks, 24 October 2026.** `npm test` passed 537, skipped 3, failed 0. The skipped tests are the live credential check, the live recovery email, and the rendered login-page check, which runs only when `PASSWORD_PAGE_BASE_URL` is set. That rendered check passed against development and the production server. `i18n:check` passed 4501 keys across 3 locales. Lint passed with 0 errors and the existing unused `previewCalls` warning. `npx tsc --noEmit` passed. `npm run build` passed. Hosted Auth was not changed. No recovery email was sent.

## Student AI Tutor pilot (local, 24 October 2026)

This is local work on top of the deployed release. It is not committed, pushed, or deployed. Migrations 053–067 are applied on the hosted database and are immutable. The owner applied `20261024120000_067_student_tutor_pilot.sql` in the hosted SQL Editor on 24 October 2026. Do not edit those files and do not run them again. No paid provider call and no deployment was made for this configuration step.

`/student/ai-tutor` uses the existing student shell. AI Tutor stays in the sidebar after Revision plan, including the mobile drawer. Students in the pilot open it directly. Students outside the pilot see the same destination with a Coming soon label. The page and the server action both check the flag, active status, entitlement, and scope again. The navigation label does not grant access. The student never receives `content.edit`, the admin tutor RPCs, or a service credential.

On 24 October an unset `STUDENT_TUTOR_PILOT` kept the tutor closed for an active Yearly plan. The subscription was not the cause. Local `.env.local` now keeps the scope `GH`, `wassce`, `shs`, and `en`, sets `STUDENT_TUTOR_PILOT=allowlist`, and lists one student profile UUID. Restart the local server after any change to those values. Do not set `STUDENT_TUTOR_PILOT=on` while the synthetic plant note is still approved. Hostinger does not read `.env.local`.

The pilot is off unless `STUDENT_TUTOR_PILOT` is `allowlist` or `on`. Country, curriculum, level, and language come only from `STUDENT_TUTOR_COUNTRY`, `STUDENT_TUTOR_CURRICULUM`, `STUDENT_TUTOR_LEVEL`, and `STUDENT_TUTOR_LANGUAGE`. All four must be set and supported, and the country must equal the student’s saved country. A missing value is not replaced with Ghana, WASSCE, SHS, or English. The selected subject must be an active subject. One question is answered at a time. There is no conversation memory, voice, attachment, or streaming. `answerVerified` stays false, and the screen shows “AI generated · Check against sources”. Passages are reference data. Titles and pages come from the stored teaching note. Embeddings stay off. Query expansion still follows `TUTOR_QUERY_EXPANSION`.

The daily cap is the current plan’s `ai_daily_limit` (the Trial plan is 5), shared with every allowance row in `ai_usage_logs`. The only application writer is `student_tutor_log_usage`: it inserts one `feature = tutor`, `request_units = 1` row when the operation is reserved, before the provider call. The outcome later updates that same row. Expansion and the answer are separate stage rows and do not add a second unit. Theory marking writes `theory_ai_marking_runs` and does not write `ai_usage_logs`. `mock-feedback`, `similar-question`, and `study-recommendation` have no application writer. A plain insert of any of those features is still a reservation: it takes the shared `student-ai` lock, checks the current entitlement, and counts one unit. Setting `counts_allowance` false on that insert does not opt out. `ai_usage_record_outcome` is the path for a call that has already happened. It records the feature and status after subscription expiry, account deactivation, or a full allowance, and that row does not add a unit or start another provider call. Every insert, including one outside `student_tutor_begin`, waits at most 3 seconds for the lock and returns `TUTOR_BUSY` when it is held. Repeating the same operation, or asking the same question again on the same day after a saved answer, does not start another provider call. A timeout stays `unknown` and is not sent again. Saving or reconciling a result that was already dispatched does not require the subscription to still be active, and it does not return the answer text. A new question, a new dispatch, and a citation read still require an active entitled student. Search scores every approved section in the exact scope, then keeps at most four teaching passages and two syllabus passages. A withdrawn citation is omitted, and the saved answer is not shown as supported by currently approved material. Provider calls run between short database transactions.

The approved synthetic plant note is testing material, not launch content. Allowlist mode can use it for the listed students. `STUDENT_TUTOR_PILOT=on` drops that note and any text marked `SYNTHETIC TEST FIXTURE` or `SYNTHETIC_TEACHING`, and must not be used while the note is still approved. Before a general launch, withdraw the synthetic note and approve the real teaching explanation in the same country, curriculum, subject, level, and language. Syllabus text remains context only. Keep `STUDENT_TUTOR_PILOT=allowlist` for this controlled pilot.

**Owner manual test, 24 October 2026.** This is separate from the automated fixture suite and the disposable-database proof. The owner signed in with the allowlisted student account and opened `/student/ai-tutor`. AI Tutor was the active sidebar item, with no Coming soon label. The scope line read Ghana · WASSCE · SHS · English. The subject menu listed English Language, Mathematics, Integrated Science, and Social Studies. For Integrated Science, the question “How do plants make food?” returned “According to the supplied passage, plants make food using light in their leaves.” The source was “synthetic plant teaching”, teaching notes, pages 2–3, with View passage. The notice was “AI generated · Check against sources”. The page and `askStudentTutorAction` both call `decideStudentTutorAccess` before any tutor work. Plan allowances, same-operation replay, unknown outcomes, citation checks, and DeepSeek query expansion are unchanged. Embeddings stay off unless `TUTOR_EMBEDDING_PROVIDER` is `openai` or `local`.

The subject control is the shared `Select`. Changing the subject keeps the typed question, clears the previous answer, and does not submit. The heading-to-card gap is slightly tighter. The book art, logo, shell, and navigation stay as accepted.

**Layout review, 24 October 2026, after the owner’s manual test.** This used `/dev/student-ai-tutor` and did not call a provider. Desktop and a 390px drawer showed AI Tutor after Revision plan, with the active highlight. The subject menu lists the four subjects, shows the selected check, closes on Escape, and moves with the arrow keys. Changing subject kept “How do plants make food?” and removed the previous answer. The ask button showed the thinking label while the fixture waited. Dark mode kept light menu text. English, French, and Italian all rendered the same screen. `npm test` passed 533, skipped 2, failed 0. `i18n:check` passed 4479 keys across 3 locales. Lint passed with 0 errors and the existing unused `previewCalls` warning. `npx tsc --noEmit` passed. `npm run build` passed and includes `/student/ai-tutor`. Migrations 053–067 were not edited.

The accepted student screen was not changed in this hardening pass. The full fixture suite is 535 tests: 533 passed, 2 skipped, 0 failed. That includes the student tutor fixtures, which use the fake provider and an in-memory store. The database proof is separate: `node scripts/local-067-student-tutor-verify/run.mjs` on disposable Postgres at port 55480, 41 passed, 0 failed. It covers a teaching section after 40 earlier sections, a scope with 45 syllabus sections, one shared allowance unit for expansion plus answer, plain inserts of the other AI features, a concurrent tutor reservation against a mock-feedback insert, a held allowance lock returning `TUTOR_BUSY` inside the 3 second bound, an outcome row after expiry and after the allowance is full, and completion retries that do not add a unit. `npx tsc --noEmit` passed. Lint reported 0 errors and the existing unused `previewCalls` warning in `scripts/local-054-tutor-source-desk-verify/run.mjs`. Localisation reported 4474 keys across 3 locales. `npm run build` passed. Migrations 053–067 are applied and immutable. Do not edit or rerun them. The layout fixture is `/dev/student-ai-tutor`, and it returns not found in production. It was checked in the browser in the previous review, in French on desktop, in dark mode, and at a 390px width. The sample answer is layout text, not an approved teaching answer. The browser was not opened again because the screen did not change.

### Hostinger variables for the controlled pilot

Set these on Hostinger. Do not copy secret values into this document, the repository, or a chat. Use the values already configured locally.

| Name | Example value |
| --- | --- |
| `STUDENT_TUTOR_PILOT` | `allowlist` |
| `STUDENT_TUTOR_ALLOWLIST` | the one student profile UUID already in local `.env.local` |
| `STUDENT_TUTOR_COUNTRY` | `GH` |
| `STUDENT_TUTOR_CURRICULUM` | `wassce` |
| `STUDENT_TUTOR_LEVEL` | `shs` |
| `STUDENT_TUTOR_LANGUAGE` | `en` |
| `TUTOR_AI_PROVIDER` | `deepseek` |
| `DEEPSEEK_API_KEY` | the existing server key; do not print it |
| `DEEPSEEK_BASE_URL` | `https://api.deepseek.com` |
| `TUTOR_QUERY_EXPANSION` | `on` |
| `TUTOR_PDF_EXTRACTION_SEAL` | the existing seal already used locally and on hosted rows; do not print it or create another |

Leave unset: `TUTOR_EMBEDDING_PROVIDER`, `TUTOR_EMBEDDING_API_KEY`, `TUTOR_EMBEDDING_DATABASE_URL`, and `EPS_ALLOW_DEV_FIXTURES`. Do not set `STUDENT_TUTOR_PILOT=on`.

### Online test checklist, after the reviewed release is published

1. Sign in as the allowlisted student. AI Tutor opens directly and the sidebar item is active.
2. Sign in as a student who is not on the allowlist. The sidebar shows Coming soon, and the page says the account is not in the pilot while the current plan stays active.
3. Ask one short question in Integrated Science. Confirm the answer, the source passage, and “AI generated · Check against sources”.
4. Ask the same question again and confirm it does not start a second provider call.
5. Change the subject and confirm the typed question remains and the previous answer clears.
6. Stop after those checks. The synthetic plant note is still testing material.

### Pilot activation, when the owner chooses to publish

1. Migrations 053–067 are already applied. Do not edit or rerun them.
2. On Hostinger, set the variables in the table above. Hostinger does not read `.env.local`.
3. Redeploy only after this local work has been reviewed and explicitly accepted. The allowance is the plan’s `ai_daily_limit`, shared with the other AI features that write `ai_usage_logs`.

## Readiness summary

The established admin content, Import Centre, Exam Papers, and untimed student objective-practice implementation is present and coherent. The two identified baseline defects are now resolved locally:

1. The five incomplete learning-mode remnants are preserved verbatim under `docs/archive/reverted-student-learning-032/`, outside TypeScript, test, route, and Supabase migration discovery. Nothing from that attempt is active.
2. New forward migration `supabase/migrations/20261008120000_033_exam_paper_publish_conflict_sqlstate.sql` replaces only the effective `admin_publish_exam_paper` definition and changes deterministic `PAPER_CHANGED_DURING_PUBLISH` from retryable `40001` to non-retryable `P0001`. Migration 030 remains unchanged.

All requested local checks now pass, including the isolated concurrent-publication database proof and production build. The repository is ready for the next learning brief once the owner verifies the remote 032/033 boundary and manually applies 033 when authorised.

## Repository state

The active `src/lib/student/learning/` directory and active migration 032 file are gone. Current intended local changes are this handover, the preserved archive, migration 033, and the focused concurrent-publication harness update. There are no tracked modifications to `package.json` or `package-lock.json`.

The documentation is partly historical and inconsistent with the repository. In particular, `docs/database/migrations.md` stops at 017 and parts of `docs/project-progress.md` / `docs/content-import-workflow.md` still describe later features as planned even though migrations and application code through 031 are tracked. Treat those statements as rollout history, not proof of current remote state.

## Established implementation to preserve

### Authentication and routing

- Session refresh and anonymous portal routing: `src/proxy.ts`.
- Shared authenticated-user/profile resolution: `src/lib/auth/require-user.ts`, `src/lib/auth/profile.ts`.
- Student role enforcement: `src/lib/auth/require-student.ts`; admin users are redirected to the admin dashboard.
- Admin role enforcement and access-denied handling: `src/lib/auth/require-admin.ts`.
- Live admin membership lookup, permission gate, and safe landing: `src/lib/admin/access.ts`, `src/lib/admin/landing.ts`, `src/lib/admin/permissions.ts`.
- Portal-specific login and registration/recovery actions: `src/lib/auth/actions.ts`, `src/lib/auth/portal-login.ts`, `src/lib/auth/register-flow.ts`, `src/lib/auth/recovery.ts`, with pages under `src/app/(auth)`, `src/app/(admin-auth)`, and `src/app/auth`.
- Server-protected shells: `src/app/(student)/student/layout.tsx` and `src/app/(admin)/admin/layout.tsx`. `/admin` redirects to the permission-checked dashboard; unknown admin paths stay in the admin shell.

Unresolved client signup/login work remains a backlog item: live SMTP/email delivery, redirect configuration, and signed-in verification are not established by this local audit. Do not mix those changes into the learning phase.

### Admin membership, permissions, and enforcement

- Migration 018 defines memberships, teams, invitations, permission registry, `admin_current_access`, `admin_has_permission`, `is_admin`, scoped RLS, permission-aware RPCs, and immutable audit controls.
- Server pages/actions gate through `getAdminContext` / `requireAdminPermission`; the database independently gates sensitive RPCs and rows.
- Permission definitions and navigation live in `src/lib/admin/permissions.ts` and `src/lib/admin/navigation.ts`; team queries/actions are in `src/lib/admin/team-queries.ts` and `src/lib/admin/team-actions.ts`.
- The shell and permission-state UI are `src/components/admin/admin-shell.tsx`, `admin-access-state.tsx`, and `admin-permission-gate.tsx`.

### Subjects, topics, Question Bank, and publication metadata

- Routes: `src/app/(admin)/admin/subjects`, `topics`, and `questions`.
- Shared read/write layers: `src/lib/content/queries.ts`, `manage-actions.ts`, `manage-supabase.ts`, `question-actions.ts`, and `question-supabase.ts`.
- Forms/views: `src/components/admin/content/subject-*`, `topic-*`, `question-*`, and `manage-fields.tsx`.
- Migration 020 makes topic and difficulty optional, adds reviewed-difficulty fields and first/last publication timestamps, preserves unknown legacy publication history, and enforces subject/topic consistency.
- Question creation/editing continues through the atomic database save path; publication/republication timestamps are trigger-controlled. Do not replace working publication flows merely to reorganise them.

### Exam Papers

- Routes: `src/app/(admin)/admin/exam-papers`.
- Rules, actions, and database adapters: `src/lib/content/exam-paper-rules.ts`, `exam-paper-actions.ts`, and `exam-paper-supabase.ts`.
- UI: `src/components/admin/content/exam-paper-form.tsx`, `exam-paper-members.tsx`, `exam-paper-ui.tsx`, and `exam-paper-views.tsx`.
- Migrations 021–022 establish papers and membership, unique original/source numbering, deferred display ordering for atomic moves, readiness, status transitions, and safe deletion behaviour.
- Migration 029 preserves paper order during import saves. Migration 030 supplies the transactional publication checks and promotion path. Existing manual publication success should be preserved; the SQLSTATE defect below is a narrow error-class correction, not a publication redesign.

### DOCX Import Centre and recent repairs

- Routes: `src/app/(admin)/admin/questions/import` and `[batchId]`.
- Extraction: `src/lib/import/docx/` parses DOCX locally and flags unsupported/ambiguous content rather than guessing.
- Upload/storage and orchestration: `src/lib/import/import-storage.ts`, `import-batch-actions.ts`, and `import-batch-supabase.ts`.
- Review UI: `src/components/admin/import/import-upload-form.tsx`, `import-workspace.tsx`, `import-views.tsx`, and `import-removal.tsx`.
- Migration 023 establishes private staging, extracted-versus-working payloads, answer confirmation, explicit warning resolution, duplicate decisions, individual saving, and bulk confirmation.
- Migrations 024–025 correct conflict codes and add lock timeouts. Migration 026 adds answer-change reconfirmation and guarded item/batch removal. Migration 027 adds coordinated save/publish/abandoned-import deletion. Migration 028 adds exact optimistic version guards. Migration 029 preserves original paper order. Migration 030 makes paper publication transactional. Migration 031 prevents deletion of imports whose paper is linked elsewhere.
- Preserve exact PostgreSQL timestamp versions (`src/lib/import/import-stamp.ts`), caller-seen `expected_updated_at` checks, idempotent/repeat saves, explicit duplicate decisions, protected-question reasons, deterministic lock order, transactional publication, and deletion safeguards. These repairs are deliberate and tested by the import and migration-safety suites.

### Existing student objective practice

- Subject discovery/detail: `src/lib/student/subjects-data.ts`, `src/components/student/student-subjects-explorer.tsx`, and `student-subject-detail-view.tsx`.
- Setup/session/results routes: `src/app/(student)/student/subjects/[slug]/practice`, `src/app/(student)/student/practice/[attemptId]`, and `results`.
- Server queries/actions/parsing: `src/lib/student/practice/queries.ts`, `actions.ts`, `rpc-parse.ts`, and `types.ts`.
- UI: `src/components/student/practice/practice-setup-form.tsx`, `practice-session-view.tsx`, `practice-results-view.tsx`, and `practice.module.css`.
- Migration 011 provides entitlement-gated, snapshot-based untimed objective attempts and server scoring. Migration 019 adds per-answer checking, explanations, answer locking, monotonic selection revisions, resume at the first unchecked question, and submitted/frozen attempt behaviour. Migration 020 adapts availability/start logic for optional topics.
- Correct answers are held in server/database answer-key snapshots and only returned by the feedback/submission path. Keep that boundary for all new modes.

### Entitlement, audit, and translations

- Entitlement is enforced in database functions through `has_active_entitlement`; student practice actions do not bypass it. Plan presentation is centralised in `src/lib/billing/plans.ts`, and checkout remains disabled.
- Application audit helper: `src/lib/security/audit.ts`. Admin audit rendering/labels: `src/lib/admin/audit-labels.ts` and `/admin/audit`. Sensitive admin/import/support RPCs also write database audit rows.
- Locale configuration and display helpers: `src/i18n/`; messages are `messages/en.json`, `messages/fr.json`, and `messages/it.json`. The locale cookie/action and shell language switchers are already shared.

## Design system and visual references

Reuse the existing primitives and scoped shell styles; do not add another UI framework.

- Buttons: `src/components/ui/button.tsx` for general use. Admin content screens also share compact classes in `src/components/admin/content/admin-content.module.css`; use the existing hierarchy before introducing another button variant.
- Action/create menus: `src/components/admin/content/question-bank-create-menu.tsx` and existing account menus in the admin/student shells.
- Searchable selectors and filters: `src/components/admin/content/admin-select.tsx` + `admin-select.module.css`; the general keyboard-accessible select is `src/components/ui/select.tsx` + `select.module.css`. Existing filter references include `question-bank-filters.tsx`, `support-inbox-filters.tsx`, and `student-subjects-explorer.tsx`.
- Inputs and validation: `src/components/ui/input.tsx`, `textarea.tsx`, `label.tsx`, `field.tsx`, plus coded validation/error messages in `src/i18n/validation-codes.ts`, `error-codes.ts`, and `use-coded-messages.ts`.
- Notices: `src/components/ui/alert.tsx`; admin content banners/empty panels are in `src/components/admin/content/content-parts.tsx`.
- Dialogs and confirmations: focus-trapped `src/components/ui/dialog.tsx` + `dialog.module.css`; specialised examples include `avatar-crop-dialog.tsx`, `remove-photo-dialog.tsx`, exam-paper controls, and Import Centre removal dialogs.
- Cards: `src/components/ui/card.tsx`. Badges: `src/components/admin/status-badge.tsx` and `ticket-badges.tsx`. Tables/tabs are currently feature-scoped rather than a single universal primitive; reuse the implementations/styles in the closest existing page.
- Loading/empty/error: `src/components/feedback/loading-state.tsx`, `empty-state.tsx`, `error-state.tsx`, `brand-loading-fallback.tsx`, and `src/components/student/student-content-loading.tsx`.
- Admin shell: `src/components/admin/admin-shell.tsx` + `admin-shell.module.css`, page heading in `admin-page-header.tsx`.
- Student shell: `src/components/student/student-shell.tsx`, `student-sidebar.tsx`, `student-topbar.tsx`, `student-bottom-nav.tsx`, and `student-portal.module.css`.
- Typography and global tokens: `src/app/layout.tsx` uses local Geist; `src/app/globals.css` defines shared navy/blue/green tokens. Student/admin CSS modules map those tokens into light/dark shells with keyboard focus, responsive navigation, comfortable desktop widths, and mobile safe-area handling.

Suitable visual references already in the repository include:

- Student subject/detail/practice: `docs/screenshots/student-subject-detail-desktop.png`, `student-subjects-catalogue-desktop.png`, `practice-setup-desktop.png`, `practice-question-desktop.png`, and `practice-results-desktop.png`.
- Student shell/responsive/dark-mode references: `docs/screenshots/student-bottom-nav-*`, `phase2-dashboard-*`, and `polish-dashboard-*`.
- Admin content: `docs/screenshots/phase2-exam-papers-list-desktop.png`, `phase2-exam-paper-detail-desktop.png`, and `phase2-exam-paper-detail-mobile-dark.png`.
- Admin shell: `docs/screenshots/admin-dashboard-*`, `admin-team-*`, and `admin-support-*`.

These files were confirmed present during the audit; they were not visually re-opened or re-approved in this handover.

Design rules derived from the code: preserve navy/blue/green identity, compact action hierarchy, roughly 44px minimum interactive targets, 16px mobile inputs, visible focus, responsive desktop/mobile shells, dark-mode variables, and EN/FR/IT coverage. Use the desktop content area but keep long reading/form text constrained. Avoid nested decorative cards, repeated notices, oversized primary actions, and tall wrapping filter blocks on mobile.

Browsing filters apply as soon as the choice changes. Use the shared select, chips and buttons, keep the filter and page in the URL, and refresh only the results that the filter governs. Do not replace the page with the full-screen branded loader, and do not remount the student shell, for that update. Long metric explanations belong in one accessible disclosure that starts closed. New pages follow the existing tokens and the accepted dashboard, Exams and Mock screens. Edit forms still use an explicit Save action.

## Migrations and remote uncertainty

Active local migration files are present in order from the four unnumbered foundation timestamps (001–004 by documentation convention) through 031, followed by forward migration 033. Number 032 is deliberately reserved because the reverted file's remote status is unknown:

- 001–006 foundation/security/question save
- 007 contact enquiries
- 008 onboarding
- 009–012 student content summaries and objective practice/grant repair
- 013 avatars
- 014–017 support/read receipts/pins
- 018 admin team and permissions
- 019 immediate practice feedback
- 020 optional topics, reviewed difficulty, publication timestamps
- 021–022 Exam Papers and simplified membership workflow
- 023–031 Import Centre, concurrency/version/removal/publication/deletion repairs
- 032 reserved; the unfinished file is archived outside migration discovery and must not be applied
- 033 non-retryable Exam Paper publication membership conflict; depends on migration 030, not on 032

**Remote application and migration-history status are unverified for every migration in this handover.** Historical docs contain claims about manual applications, but this audit deliberately made no remote connection and does not treat filenames, commits, or those claims as current proof. Before any later rollout, the owner should run a focused read-only inventory against the intended project and compare both schema objects and `supabase_migrations.schema_migrations`; do not infer one from the other and do not use `db push` while history is uncertain.

Suggested owner-run read-only history query:

```sql
select version, name
from supabase_migrations.schema_migrations
order by version;
```

For the immediate 030/031/032 boundary, also run this read-only object check:

```sql
select
  to_regprocedure('public.admin_publish_exam_paper(uuid,boolean)') is not null as has_030_publish,
  to_regprocedure('public.admin_delete_abandoned_import(uuid,boolean)') is not null as has_031_delete_guard,
  to_regprocedure('public.student_start_past_paper(uuid,uuid)') is not null as has_unfinished_032_past_paper;
```

If `has_unfinished_032_past_paper` is true, stop and inspect the live schema before planning the new phase; the local untracked file alone does not prove whether it was applied.

### Manual migration 033 steps

Do not run these until the owner explicitly authorises remote SQL and confirms the intended Supabase project.

1. Run the read-only history and object queries above. Confirm migration 030's publication function exists. Record whether any 032 learning RPC exists; do not apply or repair 032 from the archive.
2. Open `supabase/migrations/20261008120000_033_exam_paper_publish_conflict_sqlstate.sql`, review that its only behavioural change is the `PAPER_CHANGED_DURING_PUBLISH` SQLSTATE, then run the entire file once in the Supabase SQL Editor. Do not rerun migration 030 and do not use `supabase db push` while history is uncertain.
3. Run this read-only postcheck:

```sql
select
  position('PAPER_CHANGED_DURING_PUBLISH' in pg_get_functiondef('public.admin_publish_exam_paper(uuid,boolean)'::regprocedure)) > 0 as has_conflict_message,
  position('errcode = ''P0001''' in pg_get_functiondef('public.admin_publish_exam_paper(uuid,boolean)'::regprocedure)) > 0 as has_non_retryable_code,
  position('errcode = ''40001''' in pg_get_functiondef('public.admin_publish_exam_paper(uuid,boolean)'::regprocedure)) = 0 as retryable_code_removed;
```

All three values must be `true`. Applying the file manually does not by itself prove or repair migration-history rows; inspect history separately and do not insert or repair it without a focused owner-approved reconciliation.

## Reverted learning-phase remnants

The five confirmed files were moved without content changes to `docs/archive/reverted-student-learning-032/`. SHA-256 hashes matched before and after preservation. The four TypeScript files have a final `.txt` suffix because `tsconfig.json` includes `**/*.ts` repository-wide:

- `src/rules.ts.txt`: proposed Learn/Past Paper/Mock delivery rules.
- `src/rules.test.ts.txt`: five historical isolated rules tests.
- `src/queries.ts.txt`: proposed student papers/mock query adapters.
- `src/actions.ts.txt`: incomplete proposed actions, including the missing `poolTooSmallCount` import.
- `20261003180000_032_student_learning_modes.sql`: the original proposed migration, retained outside `supabase/migrations/`.

The archive README records the original paths and warning. No active route, source import, test glob, or migration replay discovers these files. They remain reference material only and are not implemented Learn, Past Papers, or Mock functionality.

## Forthcoming scope: reuse versus extension

- **Learn:** reuse the current objective-practice schema/RPC concepts, session/results components, entitlement gate, snapshots, revision handling, resume, and frozen results. Extend only where the clearer subject page/filter behaviour or shared multi-mode payload requires it.
- **Past Papers:** reuse published `exam_papers`, `exam_paper_questions`, original source/display ordering, admin duration, transactional publication readiness, practice snapshots, session/result UI, and entitlement. Extend with a verified student listing/start contract, database-clock deadline and auto-submit enforcement, mode-specific feedback release, and historical attempt compatibility. Do not assume the archived 032 contract is correct.
- **Mock:** reuse published master questions, reviewed-difficulty metadata, objective snapshot/scoring primitives, entitlement, and session/result UI. Extend with persistent setup, subject-only pools, explicit feedback selection, defensible reviewed-difficulty eligibility, stable selection/snapshot rules, and optional server timing.
- **Subject page/dashboard:** reuse `student-subject-detail-view.tsx`, `student-dashboard-view.tsx`, `subjects-data.ts`, `dashboard-data.ts`, pins, recommendations, and the student shell. Extend their view models rather than creating a parallel portal.
- **Automatic browsing filters:** reuse `AdminSelect` / `Select`, existing subject search/filter state and link-preservation helpers in `subjects-filter.ts` / `subjects-links.ts`. Add route/query-driven automatic filters within those patterns.

Historical attempts must remain readable. New payload parsers should default old rows to the current untimed Learn semantics. Answer keys must stay outside student payloads until instant feedback has been explicitly requested and an answer is locked, or until an end-feedback attempt is submitted/auto-submitted.

## Baseline verification

### Executed

| Check | Result |
| --- | --- |
| `npm.cmd test` | Passed: 309 tests total; 307 passed, 2 intentional live-fixture skips, 0 failed. The exact former failure, `no current database function raises a retryable SQLSTATE (class 40)`, now passes against effective migration 033. |
| `npx.cmd tsc --noEmit` | Passed after archived `.ts` files were renamed to `.ts.txt`. |
| `npm.cmd run lint` | Passed. |
| `npm.cmd run i18n:check` | Passed: 2,795 keys across all 3 locales. |
| `npm.cmd run build` | Passed with Next.js 16.3.5; compilation, TypeScript, page-data collection, and all 30 static-page generation steps completed. |
| `node scripts/local-026-save-verify/test-030-concurrent-publish.mjs` | Passed 8/8 against isolated embedded PostgreSQL after replay through 033. |

The initial `npm` commands through PowerShell were blocked by the machine execution policy before running; the checks above were then executed successfully through `npm.cmd` / `npx.cmd`.

### Fixture-only checks

No browser fixture flow was executed in this audit. Existing `/dev/*` fixture routes, screenshot files, and historical browser results were inventoried only. The archived learning-rules test passed 5/5 during the initial handover review but is not an active baseline test.

### Database integration checks

The existing `scripts/local-026-save-verify` embedded-PostgreSQL harness replayed active migrations through 033. The focused concurrent-publication test proved:

- a concurrent membership change returns SQLSTATE `P0001` with message `PAPER_CHANGED_DURING_PUBLISH`;
- that conflict leaves the paper and every involved question in `draft`;
- concurrent explanation removal and answer unconfirmation also leave all statuses in `draft`;
- after validity is restored, the paper and its two members publish, while an unlinked control question remains `draft`.

Result: 8/8 passed. The harness and every process it started were stopped. Its tracked `.pgdata` fixture was restored byte-for-byte after the run. No live Supabase connection was made.

### Not run

- Browser/server-action journeys; the request was baseline repair and the configured ordinary app target is non-local.
- Live signup/login, entitlement, publication, import, and student journeys.

### Baseline correction made

Migration 030 was not edited. Forward migration 033 repeats its `public.admin_publish_exam_paper(uuid, boolean)` definition with only the deterministic conflict SQLSTATE changed to `P0001`; permissions, lock order, `lock_timeout`, readiness checks, promotion, audit, and transactional rollback behaviour are preserved. The original migration-safety assertion was not skipped or weakened.

## Staged implementation plan

**Current local stage (21 October 2026):** AI Tutor source desk. The hosted database already has migrations 053–065, including the original `054` (`supabase/migrations/20261021140000_054_tutor_source_desk.sql`), whose `admin_list_tutor_knowledge` function has eight arguments. Those files are applied and must not be edited or applied again. Pagination is `supabase/migrations/20261021160000_055_tutor_source_list_pages.sql`, and it is applied. The desk stages a private UTF-8 text or Markdown file, keeps genuine page markers, saves a draft with the revision last loaded, and approves only the revision on screen. A stale revision keeps the unsaved edit and does not retry approval. The admin library pages 20 rows. There is still no student chat, voice, model call, AI scoring or adaptive learning. The note at the end of this handover is the source for what the client must supply and how to verify it. Embeddings stay off.

**Retrieval quality (22 October 2026):** migration `supabase/migrations/20261022220000_063_tutor_retrieval_quality.sql` is applied. Lexical overlap keeps short mathematical forms, a trailing `s`, heading words, and an excerpt around a complete matched token. A paraphrase with no shared words still misses.

**Tutor answer pilot (23 October 2026):** admin-only pilot at `/admin/tutor-answer` (permission `content.edit`). It retrieves approved teaching explanations in the selected scope, may list syllabus as context only, and calls DeepSeek only when teaching evidence exists. Configuration uses `TUTOR_AI_*` and does not enable theory marking. Usage reservation is applied migration `supabase/migrations/20261023120000_064_tutor_answer_pilot.sql`: one per-admin lock, the daily cap from service-role settings, dispatch saved before the provider call, and an unknown timeout kept so the same operation is not sent again. Do not apply 064 again. A timeout does not prove that no charge occurred. DeepSeek returns the completion in that same response, so a timed-out call cannot be fetched later. The service role may record a confirmed result it already holds with `tutor_ai_reconcile_unknown_run`. Successful and confirmed-failed runs stay immutable. Student chat stays off. `answerVerified` stays false. The screen uses the normal admin content width. The answer card is titled “Tutor answer”, sources list the title, section and pages, and the passage opens on request. Changing the question or scope clears the previous answer. An uncertain paid operation is not sent again.

**Answer quality evaluation (23 October 2026):** `src/lib/tutor/answer/quality-eval.ts` scores synthetic fixtures only. It does not read approved database sources. Retrieval failures are reported separately from generation failures. With the fake provider, a direct supported question passes both stages. A correct paraphrase, an unsupported question, a wrong-country passage and a syllabus-only match fail retrieval and do not call a provider. Conflicting teaching passages, an instruction embedded in the reference, and a fabricated citation are retrieval passes and generation failures. `evaluateTutorAnswerQuality()` is the automatic fake run. `evaluateTutorAnswerQualityPaid(provider, "confirm-spend")` refuses without that token and was not run. The screen check at `/dev/admin-tutor-answer` is also a fixture: it does not call the database or a provider. `?state=answer|insufficient|limit|unknown|provider` and `?theme=dark`.

**Paraphrase retrieval (23 October 2026):** lexical overlap still misses a relevant passage when the question shares no words with it. Migration `supabase/migrations/20261023140000_065_tutor_embedding_index.sql` is applied on the hosted database. Do not edit it and do not apply it again. The seven object checks passed. Embeddings stay off. It stores one vector per 700-character chunk of an approved revision, with that chunk’s hash, the section’s pages and the scope columns. The scope index narrows candidates to one country, curriculum, subject, level, language, kind and model. Cosine still scores every vector in that scope. There is no approximate nearest-neighbour index. On this machine, the latest local PostgreSQL 18.4 run of the match RPC took 2 ms for 1 vector of 8 dimensions, 5 ms for 45 vectors of 8 dimensions, and 78 ms for 40 vectors of 1536 dimensions. `EXPLAIN ANALYZE` of that 1536-dimension scan took 37 ms and used an Index Scan on `tutor_section_embeddings_scope_idx`. Earlier runs on this machine were within a few milliseconds of those figures. Match returns at most 8 chunks. It does not stop after the newest 40 sections. The match and list functions set a three-second lock timeout and do not set `statement_timeout`. A held exclusive lock made the match RPC return `TUTOR_BUSY` in 3017 ms; that is the lock timeout. A slow computation was checked separately: the caller set `statement_timeout` to 2 seconds and disabled `lock_timeout` before `select public.tutor_match_section_embeddings(...)`, and the cosine function slept for 8 seconds. That call returned `TUTOR_BUSY` in 2016 ms. The indexing command uses the same order, with a 3-second statement timeout, before each list or store. The ask screen calls `tutor_match_section_embeddings` with `createSupabaseAdminClient().rpc`, a POST to `/rest/v1/rpc/tutor_match_section_embeddings` using the service-role key. PostgREST is connected as `authenticator`, whose login settings are `statement_timeout=8s` and `lock_timeout=8s`. Before the RPC statement it runs one settings statement: impersonated-role GUCs, then `set_config('role','service_role',true)`. `service_role.rolconfig` is null, so that settings statement does not set `statement_timeout`. The match function does not set it either, and it is not hoisted. The RPC statement therefore keeps the authenticator session value of 8 seconds, which was already in force before that statement started. Eight seconds is the bound for this admin pilot. No extra timeout wrapper is added. Embeddings stay off. A withdrawn revision deletes its chunks under the same source-then-version lock, with a three-second lock timeout. Cosine similarity is a retrieval cutoff, not answer confidence. DeepSeek’s documented API is chat completions only (`deepseek-flash`, `deepseek-v4-pro` at `https://api.deepseek.com/chat/completions`). It is rejected as an embedding provider. Embeddings stay off. DeepSeek’s chat API is still rejected as an embedding provider. The optional path is the local CPU model described below, and it stays off. An OpenAI embedding key is not required. Indexing uses service-role `tutor_list_approved_embedding_chunks`, which returns each approved chunk with its section id, version id, chunk index and the SHA-256 of that chunk, and says whether that exact revision is already stored. `tutor_knowledge_chunks` stays revoked from `service_role`, `authenticated` and `anon`. The runnable command is `node --experimental-strip-types scripts/tutor-index-embeddings.mjs`. With no scope it prints a dry-run and does not connect. Local execution is the default. A hosted database is refused unless `--hosted-project` is the exact project reference `poykjcgbbjgbvzacyemm` and `TUTOR_EMBEDDING_DATABASE_URL` is the postgres connection string for that project (`db.poykjcgbbjgbvzacyemm.supabase.co`, or pooler user `postgres.poykjcgbbjgbvzacyemm`). The API URL is not a database URL. A hosted dry-run is read-only and prints the target, scope and planned chunk count. It was not run. Spending still requires `--confirm-spend --max-chunks=N` (N from 1 to 40) and was not run. Progress is written under `local-documents/tutor-answer/embedding-index-progress.json` after each stored chunk. A chunk already stored for the same section, model, chunk index, version and hash is skipped. A vector received from the provider but not yet stored is reused on the next run. A new approval or a corrected replacement version is indexed after it is approved. Withdrawal removes the chunks. A vector for an older hash or a different version is refused. Two stores in the same scope take one advisory lock for that scope and model before the dimension check, so simultaneous incompatible widths cannot both commit. Synthetic axis vectors in the tests are not an evaluation of embedding quality. 065 is applied and embeddings stay off. Do not enable the local model or OpenAI embeddings. Optional DeepSeek query expansion is the retrieval aid under review, and it stays off too. A lexical distractor is kept when its words overlap; the embedding ranker does not delete it. The synthetic comparison is `src/lib/tutor/knowledge/paraphrase-eval.ts` (fixtures, not the database). The isolated database check is `node scripts/local-065-tutor-embedding-verify/run.mjs` (31/31 on a local embedded database, not the hosted one). The indexing command was not run against OpenAI or the hosted database.

**Paid DeepSeek evaluation, not run:** `node --experimental-strip-types scripts/tutor-answer-quality-paid.mjs --confirm-spend --max-requests=4`. It reads `.env.local` inside the process, uses synthetic passages, reports retrieval separately from generation, and stops at the request maximum. Conflicting passages, embedded instructions and citation checks are included. Answer correctness still needs a person to read it. Do not run it from an agent loop.

**Local embeddings (23 October 2026):** an optional CPU model is available and stays off. DeepSeek remains the answer model. No new migration was required. The pinned identity is `local.e5-small.int8.761b726` (384 dimensions, mean pooling, L2 normalisation). It fits migration 065’s model pattern and cannot mix with OpenAI vectors. Passages use the prefix `passage: ` and questions use `query: `, which is the model’s own retrieval contract. Weights are `Xenova/multilingual-e5-small` ONNX int8, revision `761b726dd34fb83930e26aab4e9ac3899aa1fa78`, base model `intfloat/multilingual-e5-small`, MIT licence. Transformers.js is `@huggingface/transformers` 4.3.1, Apache-2.0. The int8 weight file is 118,054,593 bytes. The cache under `local-documents/tutor-answer/models` was 152,222,255 bytes after the tokenizer files were mirrored for offline loading. Do not commit that directory.

The synthetic model benchmark is not the synthetic-vector database test. Two runs on this laptop: load 1,434 ms and 2,653 ms, first query 54 ms and 50 ms, later queries about 15–29 ms, peak RSS 609,247,232 and 607,318,016 bytes. Four short queries stayed at one in flight and finished in 23 ms and 60 ms. English direct, paraphrase, misleading wording and the mathematics paraphrase ranked the intended passage (0.953, 0.851, 0.915, 0.846). An unsupported question scored 0.726, so this model uses a 0.80 cutoff instead of the shared 0.72 cutoff. French and Italian paraphrases ranked the roots passage above photosynthesis, so semantic retrieval is English only. French and Italian keep lexical retrieval. This is one laptop sample. It is not a capacity claim for 60,000 users.

Server needs: Node.js, a CPU, no GPU, about 150 MB of model files outside git, and roughly 600 MB RSS for this process before the Next.js server is added. One embedding runs at a time. A query is limited to 15 seconds after the model is loaded, and loading is limited to 120 seconds. The model is loaded once per process and is not downloaded during tests or a student request. Hostinger must install the Linux build of `onnxruntime-node` with `npm install`. This Windows measurement does not prove that machine’s latency.

Leave `TUTOR_EMBEDDING_PROVIDER` unset. Do not download, load or index the local model for this stage, and do not set an OpenAI embedding key. The recorded setup and index commands stay in this note for the earlier review. They are not the next step.

**DeepSeek query expansion (23 October 2026):** included, and off only when its flag is unset. DeepSeek is the only paid tutor provider. The accepted `/admin/tutor-answer` screen is unchanged. With the flag unset, a question that finds no teaching passage still returns insufficient evidence and does not call a provider. When `TUTOR_QUERY_EXPANSION=on`, and only after migration 066 is applied, the server searches the original question first. If that search has no teaching passage, and approved teaching exists in the same country, curriculum, subject, level and language, it reserves the daily allowance and makes one DeepSeek call for at most three search phrases of 2 to 80 characters. The original question is searched again with those phrases. The model cannot change the scope. Phrases are not passages, citations or answers. Draft and withdrawn text stay excluded. Syllabus stays context only. If no teaching passage is found, the result is insufficient evidence and the answer model is not called. If passages are found, the existing answer call uses the original question and those passages. `answerVerified` stays false. At most one expansion call and one answer call are made. Neither is retried automatically. The expansion prompt sends the question and language only.

The parent run remains the allowance and the answer record. `tutor_ai_run_stages` stores the expansion call: dispatch before the HTTP request, tokens, model, latency, outcome, and the saved phrases. A later retry of the same operation reuses those phrases. Saving the same expansion result again is idempotent even after the parent has moved on to the answer, and it does not change either row. A different result is `TUTOR_AI_CONFLICT`. The first save of an expansion result still requires the parent to be reserved. An unknown expansion can be reconciled later with `tutor_ai_reconcile_unknown_expansion`, service role only. That call does not contact DeepSeek. It keeps the original timeout detail. If the parent is still reserved and the phrases are confirmed, the parent stays reserved so the next Ask can continue with those phrases and at most one answer call. A confirmed expansion failure closes a reserved parent and does not call the answer model. An unknown or finished parent stays closed. A parent that is already dispatched is not dispatched again. Every function that needs both locks takes the per-admin advisory lock before the parent row, then the expansion row. Each database call is its own short transaction. Migration `supabase/migrations/20261023160000_066_tutor_query_expansion.sql` is applied. `tutor_ai_read_expansion` and `tutor_ai_reconcile_unknown_expansion` both respond on the hosted database. Do not edit 066 and do not apply it again. Do not re-apply 053–065.

The automatic comparison uses deterministic phrases, not DeepSeek. It is `src/lib/tutor/answer/expansion-eval.ts`. On the synthetic fixtures, expansion recovered the unseen paraphrase, the mathematics notation `x²`, and an instruction-bearing question that shared no words with the passage. It did not run for direct wording, a misleading roots passage that already shared words, conflicting passages, a wrong country, or syllabus only. The misleading match stayed a false match. Unsupported, wrong-scope and syllabus-only questions were refused without an answer call. Draft and withdrawn copies were not cited. Token usage and DeepSeek latency were not measured. This does not replace embeddings for every miss.

Isolated database check, local embedded Postgres only: `node scripts/local-066-tutor-expansion-verify/run.mjs` (31/31). It covers the identical completion retry after the parent advances, unknown reconciliation, a conflicting completion, and concurrent begin, expansion completion and answer dispatch. It was not run against the hosted database.

**Configuration.** An earlier note said query expansion was off. That described the default, not a removed feature. `parseTutorAiConfig` sets `queryExpansion` only when `TUTOR_QUERY_EXPANSION` is `on`, `true`, `1`, or `yes`. Unset, `off`, `false`, `0`, and `no` leave it off, and a question with no lexical passage then returns insufficient evidence without a provider call. The owner’s successful test set `TUTOR_QUERY_EXPANSION=on`, restarted the server, and used the same DeepSeek tutor provider. That path is unchanged.

- Set `TUTOR_QUERY_EXPANSION=on` on the server that should expand searches. Hostinger does not read `.env.local`.
- Keep the existing server-side `TUTOR_AI_PROVIDER=deepseek` and `DEEPSEEK_API_KEY`. Expansion uses that same key and does not use a second provider.
- Keep the existing `TUTOR_PDF_EXTRACTION_SEAL`. It is the same server secret already configured locally and already used to seal hosted PDF rows. Do not generate a new value, do not commit it, and do not print it.
- Optional and already used by tutor answers: `TUTOR_AI_MODEL`, `DEEPSEEK_BASE_URL`, `TUTOR_AI_TIMEOUT_MS`, `TUTOR_AI_MAX_OUTPUT_TOKENS`, `TUTOR_AI_RUN_LIMIT`, and the three `TUTOR_AI_*_COST_PER_MTOK` values.
- Do not set `TUTOR_EMBEDDING_PROVIDER`, `TUTOR_EMBEDDING_API_KEY`, or `EPS_ALLOW_DEV_FIXTURES`.

**066 is already applied.** Do not paste it again and do not edit the file. With the flag on, ask “How do green organisms manufacture nourishment from sunshine?” for Integrated Science, Ghana, WASSCE, SHS, English. The first attempt can spend one expansion request. If the phrases find the plant note, one answer request follows. A timeout is not sent again. The dev terminal should not print `expansion disabled`.

**Paid comparison, not run:** `node --experimental-strip-types scripts/tutor-expansion-quality-paid.mjs --confirm-spend --max-requests=12`. The maximum counts expansion and answer calls together. A full synthetic pass can use 12. It reads `.env.local` inside the process and does not print the key. Do not run it from an agent loop. Its result would be one sample, not a claim that query expansion replaces embeddings.

**Next bounded stage after review:** 053–067 are applied and immutable. Do not edit or rerun them. Enable query expansion on Hostinger with `TUTOR_QUERY_EXPANSION=on` together with the existing DeepSeek tutor variables. Local embeddings and OpenAI embeddings stay off. Student chat, voice and automatic approval stay off.

1. **Remote baseline gate:** verify remote 032/033 history and objects read-only; when authorised, apply only migration 033 using the manual steps above.
2. **First product slice — shared mode contract plus Learn preservation:** define a backward-compatible server payload/mode parser and tests around current untimed practice, feedback release, snapshots, resume, and frozen attempts. Keep existing Learn routes working before adding new navigation.
3. **Past Papers vertical slice:** one subject's published-paper listing through timed start, ordered snapshot, server deadline/auto-submit, and post-submit results, reusing the practice session/results UI.
4. **Mock vertical slice:** persistent setup, reviewed-difficulty pool rules, feedback setting, optional server timing, snapshot selection, and submission.
5. **Student information architecture:** clarify the subject page/dashboard, then add query-driven automatic filters using existing selectors and link-state helpers; finish EN/FR/IT, mobile, dark mode, keyboard, and isolated browser/database verification.

Recommended first implementation slice after the baseline gate is the backward-compatible shared mode/payload contract with Learn regression tests. It establishes the answer-key and historical-attempt boundary needed by both Past Papers and Mock without prematurely rebuilding the working publication or practice flows.

## Objective Past Papers review slice (8 October 2026)

Migration 033 is owner-confirmed as manually applied and verified. This local slice adds `supabase/migrations/20261008150000_034_student_objective_past_papers.sql`; archived 032 remains outside migration discovery and was not restored.

034 adds a backward-compatible `learning_mode` discriminator, paper/settings snapshots, flags, student-safe paper discovery, exact ordered capture, database-clock deadlines, retry-safe finalisation, revisioned autosave, flagging, submission and post-submit review. Historical Learn rows default to `learn`; the `mock` value remains schema-compatible for historical rows, but 034 grants no Mock RPC. Expiry finalisation is deliberately limited to `past_paper` attempts. Answer keys enter the Past Paper payload only after `submitted` or `auto_submitted`.

The subject page now obtains Past Papers through the student RPC and shows year, count, duration, instructions, access/readiness state and a consistent start action. Dedicated `/student/past-papers/[attemptId]` and results routes use the existing practice layout, shared accessible dialog, question navigator and results review. Learn routes and RPCs are unchanged. Mock, dashboard restructuring and automatic filters remain queued.

### Local verification

- `npx.cmd tsc --noEmit`: passed.
- `npm.cmd run lint`: passed.
- `npm.cmd run i18n:check`: passed, 2,803 keys across EN/FR/IT.
- `npm.cmd run build`: passed; both new dynamic Past Paper routes compiled.
- Full unit run passed: 313 tests total, 311 passed and 2 intentional live-fixture skips. The focused Past Paper tests passed 4/4, covering parsing/original numbering, flags and secrecy, server-clock timer arithmetic, incompatible-payload rejection, and static migration boundaries.
- The final isolated embedded-PostgreSQL replay applied active migrations through 034. The older 011 runner required its existing Storage stub plus the auth metadata column already used by the newer 026 runner; those temporary harness/dependency edits were restored afterward. A real packaging defect was found and fixed before replay: 034 had a UTF-8 BOM at byte 1. Focused SQL checks then passed 10/10: student-safe discovery, exact original order, pre-submit answer secrecy, frozen snapshots after live paper/question changes, autosave, flags, submission, duplicate submission, expiry finalisation and late-write rejection. No live Supabase connection was used, and every database process/data directory started for the check was removed.

### Manual migration 034 procedure

Pre-check, read-only:

```sql
select version from supabase_migrations.schema_migrations
where version in ('20261003180000','20261008120000','20261008150000')
order by version;

select to_regprocedure('public.student_subject_papers(uuid)') as papers_rpc,
       to_regprocedure('public.student_start_past_paper(uuid,uuid)') as start_rpc;
```

Expected before applying 034: `20261008120000` (033) is present; `20261008150000` and both 034 RPCs are absent. The archived 032 version must be investigated if it appears; do not repair history or overwrite its objects automatically.

Apply only `20261008150000_034_student_objective_past_papers.sql` using the owner's normal migration workflow, then run these read-only post-checks:

```sql
select version from supabase_migrations.schema_migrations
where version = '20261008150000';

select to_regprocedure('public.student_subject_papers(uuid)') is not null as papers_rpc,
       to_regprocedure('public.student_start_past_paper(uuid,uuid)') is not null as start_rpc,
       to_regprocedure('public.student_latest_past_paper(uuid)') is not null as latest_rpc,
       to_regprocedure('public.student_open_learning_attempt(uuid)') is not null as open_rpc,
       to_regprocedure('public.student_learning_save_answer(uuid,uuid,uuid,bigint)') is not null as save_rpc,
       to_regprocedure('public.student_learning_flag(uuid,uuid,boolean)') is not null as flag_rpc,
       to_regprocedure('public.student_learning_submit(uuid)') is not null as submit_rpc;

select has_function_privilege('authenticated','public.student_subject_papers(uuid)','execute') as papers_allowed,
       has_function_privilege('anon','public.student_subject_papers(uuid)','execute') as anon_denied;
```

Expected: the version exists, every RPC boolean is true, `papers_allowed` is true and `anon_denied` is false. Deployment order is migration 034 first, then the application build. Do not deploy the application first because it intentionally renders the Past Papers database-update unavailable state when the RPC is missing.

Student walkthrough: open a subject, review an eligible Past Paper's year/count/duration/instructions, start it, select and change answers while autosave is active, flag questions, leave/resume without resetting the deadline, review answered/unanswered/flagged counts in the confirmation dialog, submit, then inspect score, correct answers and explanations. Repeat with an expired attempt to confirm automatic finalisation and late-write rejection before production release.

### Migration 034 hardening (8 October 2026)

Migration 034 remains unapplied and was updated directly. Save, flag and submit now lock the owned attempt before reading `clock_timestamp()` and deciding whether the deadline passed. Save and flag no longer raise after expiry scoring: they return a typed `closed` response containing the committed terminal session, and the server actions route the student to results. This makes finalisation durable and retries safe.

Expiry is **lazy**, not scheduled. There is no background worker in this repository. If the browser is closed at the deadline, the row remains `in_progress` until the student's next paper discovery/open/save/flag/submit request calls the finaliser; that request records `auto_submitted` and `time_expired` using the database clock.

Past Paper start now uses the publication lock order: sorted member questions, then paper. It rereads membership while holding the paper lock and aborts with `LEARNING_PAPER_CHANGED` if the pre-lock and post-lock sets differ. Publication already uses question then paper locks; paper edits lock the paper without subsequently waiting for question locks. The isolated concurrency checks demonstrated that start/publication complete without a deadlock and preserve the exact two-member snapshot, while a paper edit committed during a start wait is reread into the resulting paper snapshot.

Migration 034 also replaces the legacy Learn attempt assertion with the same established contract plus an explicit `learning_mode = 'learn'` requirement. Database tests confirmed that Learn get/save/check/submit all reject a Past Paper attempt with `PRACTICE_INCOMPATIBLE_ATTEMPT`; existing Learn regression coverage continued to pass.

#### Verification evidence

- Isolated PostgreSQL replay through 034 passed the existing Learn suite and the added Past Paper checks: original numbering/order, database duration, pre-submit secrecy, answer/flag resume, durable expiry, lock-wait crossing the deadline with zero answer writes, late retry, submission, duplicate submission, Learn/Past mode isolation, concurrent publication/start and concurrent paper-edit/start.
- The embedded PostgreSQL wrapper completed every assertion but its Windows shutdown cleanup did not return before the command timeout. No PostgreSQL listener/process remained afterward; the disposable `.pgdata` directory was removed manually. The wrapper's temporary `userInfo()` workaround in `node_modules` was restored.
- Full unit tests: 313 total, 311 passed, 2 intentional live-fixture skips, 0 failed.
- TypeScript, ESLint, translation parity (2,852 keys in EN/FR/IT), and the Next.js 16.3.5 production build passed.
- Database-backed browser verification is blocked: the application server actions require a Supabase HTTP/Auth/PostgREST endpoint, Docker is not installed on this workstation, and no isolated local Supabase stack is running. The available `/dev` routes are nonpersistent fixtures, so they were not substituted. Consequently the requested real-form desktop/mobile/dark-mode journey remains unexecuted; database behavior and production compilation are verified, but browser evidence is still required against an isolated Supabase stack before release.

#### Manual 034 pre/post checks

Before applying, run only the read-only history/object checks in the procedure above and confirm `20261008150000` plus every 034 RPC are absent. If archived `20261003180000` appears, stop and reconcile it separately; do not rerun or overwrite it.

Apply the final local `20261008150000_034_student_objective_past_papers.sql` exactly once through the normal authorised migration workflow. Then run the existing read-only post-check and additionally inspect the effective definitions:

```sql
select
  position('learning_mode is distinct from ''learn''' in pg_get_functiondef('public.student_practice_assert_attempt(uuid,uuid,boolean)'::regprocedure)) > 0 as learn_isolated,
  position('v_now := clock_timestamp()' in pg_get_functiondef('public.student_learning_save_answer(uuid,uuid,uuid,bigint)'::regprocedure)) > 0 as save_uses_locked_clock,
  position('''closed'', true' in pg_get_functiondef('public.student_learning_save_answer(uuid,uuid,uuid,bigint)'::regprocedure)) > 0 as save_returns_closed,
  position('''closed'', true' in pg_get_functiondef('public.student_learning_flag(uuid,uuid,boolean)'::regprocedure)) > 0 as flag_returns_closed,
  position('order by id for update' in pg_get_functiondef('public.student_start_past_paper(uuid,uuid)'::regprocedure)) > 0 as sorted_question_locks,
  position('LEARNING_PAPER_CHANGED' in pg_get_functiondef('public.student_start_past_paper(uuid,uuid)'::regprocedure)) > 0 as membership_revalidated;
```

All values must be `true`. Then perform the student walkthrough only against the intended non-production project: verify the project identifier first, start a short-duration published objective paper, confirm original numbering and the frozen duration, reload/resume after answer and flag changes, inspect network/RPC payloads for absent keys/explanations before submission, submit twice, and repeat across expiry on desktop, mobile and dark mode. Do not deploy the application before 034 is applied.

## Authentication slice (10 October 2026)

### Confirmed cause and local corrections

The reported generic registration failure was reproducible in the application error mapper: Supabase Auth error `email_address_not_authorized` was classified as `unknown`, producing the unexplained generic “try again” copy. That error is consistent with Supabase's restricted built-in email sender when custom SMTP is not connected. The hosted response itself was deliberately not called, so the exact hosted provider response remains owner-verifiable rather than inferred as proven.

Authentication settings, confirmation requirements, subscription access, accounts and migrations were not changed. Resend remains disconnected and no custom domain is assumed to exist.

The local fix:

- classifies restricted/disabled email delivery separately from invalid form data, wrong credentials, unconfirmed email, rate limits, redirect configuration and connection failures;
- shows a clear EN/FR/IT email-delivery status inside the existing registration or recovery form;
- converts rejected Supabase transport promises into recoverable form results instead of allowing a Server Action error boundary to replace the page;
- applies the same recovery to login, signup, recovery requests, password updates, profile/session checks and email-link completion;
- sends callback transport failures to a safe local login/recovery URL;
- treats an unavailable Auth service as anonymous in the proxy and optional-session resolver, keeping public auth forms renderable while protected routes still fail closed;
- preserves the explicit-Continue email callback, so link-prefetch protection is unchanged.

No resend-confirmation feature or SMTP bypass was added. “Resend” in the remaining configuration work refers to the external email provider, not a mocked or application-generated delivery path.

### Registration, profile and onboarding contract

An isolated embedded-PostgreSQL replay inserted a disposable `auth.users` row with malicious `role = admin` metadata. The existing trigger created an active `student` profile, preserved the safe full name and ignored the privileged role. The account initially had no `student_onboarding` row, matching the application design: the shell uses an empty onboarding fallback and the authenticated student persists the first row when onboarding state is recorded. The test then inserted that first row through the authenticated RLS role and confirmed `dashboard-v1` defaults.

The old 018 harness also reported one unrelated stale function-allowlist failure because it replays later migrations and its allowlist predates the newer admin RPCs. The two focused registration/onboarding assertions passed. Its Windows wrapper later hung during PostgreSQL shutdown; no listener remained, its disposable data directory was removed, and the temporary embedded-Postgres dependency workaround was restored.

### Verification evidence and limits

- Auth-focused unit tests: 44 total, 42 passed and 2 intentional live-integration skips. Coverage includes restricted email delivery, thrown transport failures, unconfirmed email, wrong credentials, inactive/missing profiles, student/admin portal isolation, staged-cookie discard, safe return URLs, callback/recovery intent and prefetch-safe completion.
- Full unit suite: 331 total, 329 passed, 2 intentional live Auth/email skips, 0 failed.
- TypeScript, ESLint, translation parity (3,256 keys in EN/FR/IT), and `git diff --check`: passed.
- Production build: passed in a disposable workspace/build directory so the owner's already-running development server and its `.next` directory were not touched. All 31 static-generation steps completed.
- Real application browser smoke against a deliberately unavailable loopback Auth target: login, registration and password recovery stayed inside their forms, displayed the connection status, re-enabled submit, and produced no browser page errors. Callback failure returned to `/login?error=connection`; `/student/dashboard` returned to `/login?next=/student/dashboard`; an external `next` URL was discarded.
- Actual Supabase credential/session/email integration was not run. Docker is unavailable, checked-in local Auth configuration disables signup, and `.env.local` targets hosted Supabase. The hosted target was not contacted. Therefore confirmed-account login, real cookie refresh across reload, provider logout, real confirmation/recovery tokens and delivery are still manual hosted checks—not fixture or mock successes.

### Manual checklist for the current hosted URL

First confirm that the intended origin is still `https://exams-prep-solutions.vercel.app`, that `NEXT_PUBLIC_APP_URL` and Supabase Site URL match it exactly, and that `/auth/callback` plus the origin wildcard are allowed redirects. Use only dedicated test accounts whose state is known; do not delete, recreate or auto-confirm existing client accounts.

1. Register a new permitted test email. Confirm that a successful request opens `/register/check-email`; if the provider returns a restricted-delivery error, confirm the form explains email delivery rather than showing generic “try again”.
2. Confirm the email once through the explicit callback Continue button. Verify the resulting profile is an active student and that onboarding begins from its empty/default state.
3. Log in with an existing confirmed active student, refresh a protected page twice, follow an internal `next` link, then log out. Confirm the protected page returns to `/login` afterward.
4. Try the same confirmed student on `/admin/login` and an administrator on `/login`; confirm neither wrong-portal attempt commits the new session. Verify legitimate administrator login lands on an allowed admin destination.
5. Check wrong password, an unconfirmed test account and an inactive test account separately. Expected messages are credentials, email confirmation required and inactive account respectively.
6. Request password recovery, open the fresh link without pre-consuming it, press Continue, change the password, and confirm the recovery session cannot open student/admin pages and is locally signed out afterward.
7. Repeat one confirmation/recovery link after use and one expired link. Confirm neither loops or spins indefinitely and both provide the appropriate login/new-link route.
8. Test `next=https://example.invalid`, `//example.invalid`, `/admin/login` and a valid same-role protected path. Only the valid same-role path may survive.

### Resend and domain work to complete later

After a domain is purchased, verify that domain in Resend, create a restricted production API key, and connect it only through Supabase Auth SMTP settings: host `smtp.resend.com`, port `465`, username `resend`, the Resend key as password, and a verified-domain sender such as `Exam Prep Solutions <noreply@your-domain>`. Do not add the Resend key to the Next.js application.

Then recheck Supabase Site URL/redirect allowlists, install the existing confirmation and recovery templates from `docs/architecture/authentication.md` (prefer the documented `token_hash` callback form for cross-device use), and test delivery, spam placement, rate limits, expiry and one-time use with isolated addresses. Until that is complete, genuine signup confirmation and password-recovery email delivery remain unverified.

## Theory import foundation (10 October 2026)

This is a local prototype only. It adds no migration, route, production action or screen and does not
change the accepted Import Centre workflow. Migration 041 was treated as applied; no applied migration
was edited and archived 032 was not restored.

### Implementation and compatibility

- `src/lib/import/docx/paper.ts` detects explicit Objective/Theory boundaries and routes each range.
- `src/lib/import/docx/theory.ts` stages main questions, sections, nested parts, suggested-answer blocks,
  source paragraphs, warnings and unsupported content separately.
- `src/lib/import/docx/index.ts` exposes the prototype as `extractPaperDocx`; the existing production
  `extractDocx` signature/result remain objective-only.
- `src/lib/import/docx/extract.ts` additionally recognises explicit objective lines in the form
  `B = explanation`. Bold-option conflicts still require review.
- `scripts/local-docx-extract/run-paper-prototype.ts` writes JSON and a hierarchy report only to the
  existing git-ignored `scripts/local-docx-extract/out/` directory. The two client files and their
  extracted text remain outside git and were not changed or sent to a service.

The parser resolves Word numbering through the document's numbering definitions, levels and restart
overrides. Main-question list families are detected structurally; sample numbering IDs are not hardcoded.
Numbered solution points stay within suggested answers. Tables, images and equations are surfaced as
unsupported review content rather than discarded.

### Real-document evidence

- 2022 theory document: 219 Word body blocks; 10 main theory questions; Sections A/B/C; 24 part nodes;
  22 suggested-answer associations; 0 unsupported items; all 10 require normal confirmation and none is
  blocked. Nested `(a)/(b)` and `(i)/(ii)` structures remain associated with their answers.
- 2025 mixed document: the Objective boundary contains 351 blocks, 50 questions, 200 options, 50 explicit
  answer candidates and no missing explanation. The Theory boundary contains 203 blocks, 10 main
  questions, 14 part nodes and 19 suggested-answer associations; 9 require normal confirmation and 1
  needs attention. No unsupported item was found.
- The one attention item is 2025 theory question 1. Its part-like answer heading is kept as answer content,
  and the prompt's individual scope versus the answer heading's nation scope is explicitly flagged. The
  source was not corrected.
- Neither document supplies explicit marks, overall duration or question-selection/answer-all rules. They
  remain unknown. Section headings were not treated as topics.

Focused synthetic tests pass 15/15 for mixed boundaries, explicit answer/explanation lines, Word numbering
and restarts, nested parts, numbered solution lists, ambiguous and missing answers, unsupported tables,
conflicting answer signals and unchanged legacy objective extraction. The full unit suite passed with 335
tests (333 pass, 2 intentional live-service skips), and TypeScript, ESLint and `git diff --check` passed.
No database/browser check is relevant because this slice has no schema or UI.

### Storage slice

The schema and isolated harness described above are now in the following section. The Import Centre review
for theory and mixed documents is in the section after the storage limits.

Full rationale, workflow and unknown client decisions are in
`docs/question-import/architecture-proposal.md` section 12 and
`docs/question-import/implementation-plan.md`.

## Theory import storage (10 October 2026)

Local additive migration only: `supabase/migrations/20261010220000_042_theory_import_storage.sql`.
It is the next file after 041. Applied migrations were not edited and archived 032 was not restored.
No remote SQL, commit, push or deployment was run.

The migration adds `import_batch_sections` in source order so an objective paper and a theory paper can
be linked independently. Nested parts live in `theory_question_parts` with a stable key and the original
label. Suggested answers live in `theory_suggested_solutions`: the extracted copy cannot be overwritten,
the working copy can, and approval is explicit. Rubric rows remain `theory_marking_points`, require a
positive mark, and are not created from a suggestion. `questions.model_answer` is left null. Unknown
duration, part marks, paper marks and `question_selection_rule` stay null.

Repeated staging and saving reuse the same item, question and part ids. Direct item updates still cannot
change `extracted`. Students cannot read or write suggestions. Objective import RPCs are unchanged.
Their item updates and deletes are refused when the row is a theory item, so they cannot approve it,
resolve its warning, or turn it into an objective bank question. Objective correction, a second
correction after another item has been saved, save, removal and reset still work on objective rows.

Hardening before rollout, still in the same unapplied file:

- Staging drops client `approvals`, `rubric`, `rubricApproval` and suggestion `approved` flags. Suggestion
  approval is written only by `admin_approve_theory_suggestion`, as `{ by, at, revision }`. The revision is
  the suggestion text plus the prompt of that part and every ancestor prompt. Editing a parent prompt drops
  descendant approvals and leaves an unrelated branch untouched. The original approver and time are kept
  when the revision is unchanged, including an approval made before the first bank save. Save copies those
  values. Working text is never stored as the extracted copy.
- Rubric approval is `{ by, at, revision }` on the working copy, written by `admin_set_theory_import_rubric`.
  The revision is the ordered points plus the prompt context of each point. Save copies that approver and
  time. A prompt or point change requires a new approval. A suggestion-only edit does not.
- Root suggestions use the same block validation as part suggestions. A tree deeper than eight parts
  raises `THEORY_TREE_TOO_DEEP` instead of being stored without its deepest parts.
- Save locks an existing question before the paper, and both must still be drafts. Published and archived
  questions and papers are refused. Once a section has a saved item, its paper cannot be changed. Save
  checks section ownership, theory kind, paper type and subject again.
- Correction updates the staging copy only. Question text, parts, suggestions and rubric reach the bank
  together in the Save transaction. A failed save leaves the previous bank row unchanged.
- There is no theory remove or reset RPC yet, so those legacy calls fail for theory rows.

Isolated proof: `node scripts/local-042-theory-import-verify/run.mjs` — 53/53 on disposable Postgres,
synthetic fixtures only. `npx tsc --noEmit` and `npm run lint` passed. The full unit suite was not
repeated because this slice adds no TypeScript production code.

Remaining limits: an unapproved rubric can still be saved, with the points left unapproved until the
rubric operation is repeated. Correcting a published or archived question updates the staging copy only;
the bank row stays until the question is draft again. Approval identity was proved for the batch owner,
because a second admin cannot approve that batch. There is still no theory remove or reset RPC.

Outstanding decisions: whether an approved suggestion may become a model answer; the 2025
individual/nation correction; and the unknown duration, marks and selection rules. Those values were not
inferred.

## Theory and mixed Import Centre (11 October 2026)

The existing Import Centre now reviews objective, theory and mixed DOCX batches. There is no separate
theory import screen. Upload uses `extractPaperDocx`. A document with no theory section still follows
the objective `finalizeExtractedBatch` path. A theory or mixed document stages sections with
`admin_stage_theory_import`, then inserts objective items with the existing item RPC.

Each detected section shows its kind, detected subject, year and paper number, and always shows duration,
marks and selection as unknown. Linking an existing draft paper is explicit. Creating a paper is offered
only while the section has no saved item, requires a subject and a four-digit year, and refuses a second
paper with the same subject, type, year and paper number before insert. That application check is the
duplicate guard when exam body and country are empty, because the database identity index does not cover
those nulls. Created papers do not receive duration, instructions, expected count, country or session.

Theory review keeps the extracted prompt beside the working prompt, including nested part labels.
Suggested answers stay unapproved until `admin_approve_theory_suggestion`. Rubric points are entered and
approved only through `admin_set_theory_import_rubric`. Save item, Save and continue, and Bulk Save call
`admin_save_theory_import_item`. Staging corrections stay in staging until that save. Publication is still
the separate objective action. No migration after 042 was required.

Verified on disposable Postgres (`scripts/local-043-theory-import-ui`, port 3011) in the real review UI:
objective-only review is unchanged, theory nested parts survive refresh, originals stay separate from
working text, an unapproved item is refused, repeated save keeps one question, mixed batches show both
reviewers in one progress view, and create-paper refuses the existing Social Studies theory paper.
`scripts/local-042-theory-import-verify/run.mjs` passed 53/53. Unit tests, typecheck, lint, localisation
and the production build were run for this slice. Student theory answering, delivery, marking and AI
scoring were not built.

Still open: no theory remove or reset RPC; a cleared rubric can still be saved unapproved; a
`prompt_answer_scope_mismatch` warning cannot be resolved and blocks save; an approved suggestion is not
a model answer, so imported theory drafts stay unpublished; objective rows in a mixed batch are not
stamped with `section_id`.

A real theory DOCX was stored, then staging threw `theory_empty_prompt` because questions 2–10 have no
stem and one parent part only holds nested markers. That exception was shown as a secure-storage failure
and left a failed batch with no questions. Staging now keeps the source label for a missing stem or
parent prompt and records a review warning. The private `question-imports` bucket is unchanged. Upload
stores the file before creating a batch, and a failed stage removes that shell without deleting saved
bank questions. The permanent five-step guide is a Tutorial dialog on Import questions only. A missing
`admin_stage_theory_import` is still logged and shown as theory storage unavailable until migration 042
is applied. Theory publishing stays unavailable.


## Personalised revision plan (16 October 2026)

Local-only first slice. No commits, pushes, deployments, remote SQL, live data changes or paid API calls. Applied migrations including 047 were not edited. Forward migration is `048`.

### Recommendation rules

1. Weak topic: at least five objective scored/checked answers whose frozen `question_snapshot.topicId` matches the topic, accuracy below 60%. Theory answers and AI draft suggestions are excluded.
2. Weak order (stable): ascending accuracy, then scored descending, subject name, topic name, topic id. Only topics with an active subject/topic and a live published objective pool are recommended.
3. Fill remaining slots (up to three active `ready` / `in_progress` / `unavailable` activities) with general subject Learn practice from pinned subject slugs; if none are pinned, active subjects with a published objective pool, ordered by name. `topic_id` is null so questions without topics remain reachable through general practice.
4. Recommended question count is the largest of 5 / 10 / 15 / 20 that fits the eligible pool, or the pool size when it is below 5. The UI shows that count before Start.
5. Completion: an activity becomes `completed` only when its linked Learn attempt is `submitted` or `auto_submitted`. Starting is not completion; completion is not mastery.
6. Ordinary plan loads never re-open a topic/subject that already has a completed activity on this plan. Explicit **Refresh recommendations** may recommend again when evidence still warrants practice. Refresh replaces `ready` / `unavailable` slots only; `in_progress` and completed history are preserved.
7. Start/resume always recheck entitlement. New starts also recheck live content. Resuming a frozen linked Learn attempt keeps the Learn snapshot contract. Client request reuse requires ownership, Learn mode, subject, topic, compatible setup and `in_progress` status; mismatched or unrelated completed attempts are rejected and never complete an activity.
8. Lock order is plan then activity on load, refresh and start. Public locking RPCs use a 3s `lock_timeout`. Content unavailability persists via a structured `status: unavailable` return (not UPDATE-then-RAISE). Tables grant authenticated SELECT only.

Not in this slice: ranking, rewards, AI Tutor, payments, or adaptive question selection.

### Pre-apply hardening (16 October  mid-afternoon)

Migration 048 was still unapplied, so the six verified issues were fixed in place (applied migrations untouched):

1. Attempt linking through `client_request_id` validates Learn compatibility; `REVISION_REQUEST_MISMATCH` otherwise.
2. Entitlement before every start/resume return, including idempotent retries.
3. Plan-before-activity locks; bounded timeouts; no deadlock masking.
4. Durable unavailable via structured payload; UI refreshes and shows the note.
5. Completed history kept; explicit refresh may re-recommend still-weak topics; ordinary reload does not.
6. Explicit revoke of authenticated INSERT/UPDATE/DELETE; SELECT-only verified in the harness.

### Files and migration

- Migration: `supabase/migrations/20261016140000_048_student_revision_plan.sql`
  - Tables: `student_revision_plans`, `student_revision_plan_activities` (RLS select-own).
  - RPCs: `student_revision_plan`, `student_revision_plan_refresh`, `student_revision_plan_start` (session identity via `revision_plan_actor`; start reuses `student_start_objective_practice`; plan payloads never include answer keys; business conflicts use non-retryable `P0001`; start lock wait bounded at 3s).
- App route: `src/app/(student)/student/revision-plan/page.tsx` (`/student/revision-plan`, not billing `/student/plans`).
- Lib: `src/lib/student/revision-plan/{types,parse,links,queries,actions,revision-plan.test}.ts`
- UI: `src/components/student/revision-plan/{student-revision-plan-view,revision-plan-actions,revision-plan.module.css}.tsx`
- Progress entry: `Open revision plan` on `student-progress-view`.
- Nav / routes: `revisionPlan` in `studentRoutes`, `STUDENT_NAV_PLAN`, shell title matching, `implementedRoutes`.
- Fixture: `src/app/dev/student-revision-plan/page.tsx` (visual only; Start/Resume call live actions and need a real session).
- i18n: `messages/{en,fr,it}.json` (`meta.studentRevisionPlan`, `student.nav.revisionPlan`, `student.revisionPlan.*`, `progress.openRevisionPlan`).
- Isolated DB harness: `scripts/local-048-revision-plan-verify/run.mjs`

### Verification evidence

| Check | Result |
| --- | --- |
| Isolated Postgres (synthetic fixtures) | `node scripts/local-048-revision-plan-verify/run.mjs` — **32/32** after hardening |
| Revision-plan unit tests | **5/5** (includes durable unavailable parse) |
| Typecheck | `npx tsc --noEmit` — pass |
| Lint | `npm run lint` — pass |

Harness coverage now also includes: SELECT-only privileges and blocked direct INSERT; mismatched request IDs; unrelated completed attempts never completing an activity; expired-access resume; concurrent start versus held plan lock (`REVISION_BUSY`); durable unavailable status; ordinary reload vs explicit refresh re-recommendation of a still-weak topic.

**Not claimed:** a signed-in browser walkthrough against a remote or owner-applied database. Migration 048 is still local-only until the owner applies it.

### Exact manual checks (owner)

1. Apply migration `048` on the intended project when authorised (do not edit applied migrations).
2. Sign in as an active entitled student → Progress → **Open revision plan**.
3. With little or no scored evidence: see general practice only; no topic labelled weak.
4. After ≥5 scored objective answers on a topic below 60%: refresh recommendations; see that topic with a reason such as "You answered 4 of 10 correctly" and the actual question count.
5. Start → existing Learn session; refresh the plan page and Start again → resume same attempt; submit Learn → activity moves to completed; Refresh recommendations keeps completed and unfinished in-progress work.
6. Repeat with expired access, another student's activity id (must fail), inactive topic, and subjects with untopiced questions via general practice.
7. Check EN/FR/IT, dark mode, keyboard focus, and 360/390px widths. Confirm mobile dashboard and configurable bottom nav are unchanged.

### Short student walkthrough

Progress → Open revision plan → read the short list (up to three) → open **How recommendations work** if needed → Start or Resume → complete the Learn session as usual → return to see the activity completed → Refresh recommendations for the next eligible work without losing an unfinished attempt.

## Progress and revision layout (16 October 2026)

Visual refinement of Progress and Revision plan. Calculations, revision rules, Learn sessions, and the student shell are unchanged. Hiding an attempt is a display preference only.

### Layout conventions

- Progress header is one row: short subtitle under the title, compact primary **Revision plan** button on the right. On a narrow screen the button wraps under the title. There is no large “About these numbers” block. Metric distinctions stay in the labels, with one screen-reader sentence on scored answers, accuracy, and unanswered.
- Primary totals sit on the surface card. Mode counts sit on the softer card directly underneath. Page gap is `0.65rem`.
- Assessment by subject and Topics to improve are equal desktop columns, tops and bottoms aligned. Each list scrolls inside a focusable region capped at `16rem` from `900px` up. Below that, the lists use their natural height. Empty states stay one short line.
- Attempt history shows five rows. Columns are subject, mode, date, result or status, and actions. Previous/Next stay compact, and the range reads `1–5 of 7`. Existing rows stay visible while the next page loads. Filters, `mode` / `subject` / `page` / `history` URL state, Back, and stale-response protection stay.
- **Hide from history** is one row action. **Hidden attempts** lists those rows and offers **Restore**. The sentence “Hidden attempts still count towards your progress.” appears once above the list. Hiding the last row of a page moves back one page.
- Revision plan puts **Back to Progress** as a compact outline button with a left arrow beside the title, and **Refresh recommendations** beside **Next activities**, with a small gap before the activity cards. One activity uses a `36rem` card. Two share a row from `720px`. Three share a row from `1100px`. Card actions sit at the bottom of the card.
- Sidebar active state is one item: the longest matching destination. Dashboard matches only its own path, so Revision plan does not highlight Dashboard.

### Hide preference

- Migration: `supabase/migrations/20261016180000_049_progress_history_visibility.sql` (new; 041 and the theory history migration are not edited).
- Table: `student_progress_hidden_attempts` (`student_id`, `attempt_id`, `hidden_at`). RLS select-own. Authenticated `SELECT` only. Writes go through `student_set_progress_history_hidden`.
- `student_progress_history` gains a fifth `p_hidden` argument. The four-argument function still exists and returns the visible list, so Progress works before 049 is applied. The hidden view and the hide action report unavailable until 049 exists.
- `student_progress_summary`, weak-topic evidence, revision completion, admin records, and result routes are not filtered by this table.

### Verification evidence

| Check | Result |
| --- | --- |
| Isolated Postgres (synthetic fixtures) | `node scripts/local-049-progress-hide-verify/run.mjs` — **10/10** |
| Progress, navigation, and revision-plan unit tests | **14/14** |
| Typecheck | `npx tsc --noEmit` — pass |
| Lint | `npm run lint` — pass |
| Localisation | `npm run i18n:check` — **3832 keys × 3** |

Isolated checks: authenticated SELECT-only and blocked direct INSERT; another student cannot hide; owner hide removes the row from visible history and lists it when `p_hidden` is true; the `exam_attempts` row remains; `student_progress_summary` JSON is identical before and after; restore returns the row; page size is 5.

Fixture browser checks on `/dev/student-progress` and `/dev/student-revision-plan` (sample data, not the signed-in database): five-row pager and `1–5 of 7`; hiding the last page-two row returns to page 1; hidden view and Restore; Learn filter URL and Back; equal Progress columns; one, two, and three revision cards; only the current sidebar item active; 360px and 390px without horizontal overflow; dark mode; EN, FR, and IT. Start and Refresh were not clicked, because those buttons call the live revision actions.

**Not claimed:** a signed-in walkthrough of hide/restore or Start/Resume against the owner’s database. Migration 049 is local until the owner applies it.

### Exact manual checks (owner)

1. Apply migration `049` when authorised. Do not edit 041, the theory history migration, or 048.
2. Sign in → Progress. Confirm the short header, **Revision plan** at the top right, five history rows, and unchanged totals.
3. Hide one attempt. Totals, topics to improve, and View results for that attempt stay as they were. Open **Hidden attempts**, read the one-line note, and Restore.
4. On the last row of a page, hide it and confirm the pager steps back.
5. Revision plan: Refresh stays beside **Next activities**; Start/Resume still open the same Learn attempt; only Revision plan is highlighted in the sidebar.
6. Repeat the header, history, and plan layout in dark mode, EN/FR/IT, and at 360px and 390px.

Stop for review.

## Authentication hardening (16 October 2026)

Duplicate signup with confirmation enabled returns an obfuscated user and no email. The register action now treats an empty identity list, a missing session, or a mismatched session as “await email” and does not create or update a profile. The check-email screen is neutral and can resend a confirmation with a 60-second cooldown. Password updates map “same as current password”, weak passwords, and a dead recovery session to specific messages. After a successful reset the recovery session is signed out locally and the intent cookie is cleared. The Continue page still exchanges the recovery code only after the button press. Email copy for Supabase is in `docs/auth-email-templates/README.md`. No migration. Do not turn off email confirmation. Paste the templates and finish Resend SMTP manually.

Stop for review.

## Contact and support email (16 October 2026)

Public contact still stores `contact_enquiries`. After a saved enquiry, the server sends one notification through the Resend HTTP API to `support@examsprepsolutions.com`, with Reply-To set to the visitor. Auth email stays on Supabase SMTP. A new student ticket still lives in the database; a notification email is extra and a mail failure does not discard the ticket. No visitor acknowledgement email. No migration. Hostinger needs `RESEND_API_KEY`, `SUPPORT_EMAIL`, and `NEXT_PUBLIC_APP_URL=https://examsprepsolutions.com`.

Stop for review.

## Dashboard and Rankings visual polish (17 October 2026)

Focused visual pass against the approved Dashboard and Rankings references. No database or migration edits (`050` / `051` untouched). No commits, pushes or remote changes.

### Navigation

- **Rankings** is restored in the student sidebar immediately after **Progress**. Single active destination. **Back to website** stays removed.
- Progress was inspected (fixture + localisation): no visible “Directory” label. Admin student directory is unchanged.

### Dashboard

- Motivation strip (streaks / weekly goal / next badge) replaces the old statistics strip once migration `052` is applied; academic statistics remain on Progress. Without `052`, the previous learning-summary strip remains as a fallback.
- **Today’s focus** section heading + soft blue recommendation panel; short practise lede; no repeated question-count copy.
- Tighter subject cards with pastel icon tints; access plan stays under subjects.
- Recent activity uses compact separator rows (not large blue blocks).
- Mobile shell preserved (hamburger + bottom nav Home / Exams / Mock / Profile).

### Rankings

- Prominent trophy heading; joined overview strip; slim filters; pastel metric tiles when a board exists.
- Leaderboard + insights headings; medal accents; highlighted **You** row; shared ranks; gap ellipsis when You sits below the top block.
- Empty state consolidated: trophy art, “Your first ranking starts here.”, one explanation, **Open Exams**. Overview values stay honest (`—` / `0`). No stacked empty panels and no fake participants.

### Fixtures (not production / not hosted DB)

- Populated: `/dev/student-rankings` — ≥6 synthetic participants, tie at rank 1, You at #12, insights, ranked papers.
- Empty: `/dev/student-rankings?empty=1`.
- Dashboard sample: `/dev/student-dashboard?pins=1&access=active&activity=1`.

### Omitted from the references (not built in the polish pass)

- Weekly Activity League, XP, rewards, streak freezes, notifications, movement arrows, speculative “two more answers” predictions. Streaks / weekly goals / starter achievements shipped separately in migration `052` (see below).

### Local proof (this pass)

| Check | Result |
| --- | --- |
| Typecheck | `npx tsc --noEmit` — pass |
| Lint | `npm run lint` — pass |
| Localisation | `npm run i18n:check` — **4053 keys × 3** |
| Unit tests (student + permissions) | **44/44** |
| Fixture browser review | Desktop 1280, mobile 390, dark dashboard; Progress checked for Directory |

Screenshots under `docs/screenshots/visual-*.png` are **fixture verification only**. They do not prove hosted-database behaviour.

### Manual checks when you choose to publish

1. Apply `050` then `051` (then `052` if publishing motivation) yourself if not already applied. Do not edit earlier migrations.
2. Confirm Rankings sits after Progress in the sidebar; Back to website stays gone.
3. Nickname on Progress; leave rankings from Settings without profile save enrolling anyone.
4. Live boards: filters, ties, waiting boards, withdrawn visibility per ranking rules.
5. Repeat EN/FR/IT, dark mode, 360/390px against the references.

Stop for review.

## Academic rankings (17 October 2026)

Migration `supabase/migrations/20261017120000_050_academic_rankings.sql`. Do not edit 001–049. Nothing has been applied to the hosted database.

Weekly Activity League, streaks, XP and rewards are not in this slice. There is no movement arrow: no historical rank snapshot exists, so none is invented.

### Rules

- Only a completed objective Past Paper can rank. Learn, every Mock mode and theory do not.
- `ranking_settings.launch_at` is set to `clock_timestamp()` when this migration is applied. An attempt that started before that time is never eligible.
- Rankings are optional. The student chooses a nickname of 2–20 characters. It cannot be their full name, email, email local-part, or a nickname that contains their phone number. The field is never prefilled from the full name.
- Consent, nickname, paper version and competitive conditions are frozen on `exam_attempts` when the Past Paper starts. Turning rankings on later cannot make that attempt eligible. A retried start with the same client request id does not freeze again.
- The comparable cohort is a SHA-256 of the frozen duration, paper id, objective scoring rule, and the captured question membership and content. The same paper id with a changed duration or question content is a new cohort. Older cohorts stay.
- The ranking score is the existing exam percentage, `round((objective_score / maximum_score) * 100, 2)`. Scoring itself is unchanged.
- Competition rank is 1, 2, 2, 4. Equal scores share a rank. Time taken is not a rank. Pagination may order ties by the opaque entry id.
- Ranks and Top percent are returned only when at least five entries are publicly visible. Below that the board says it is waiting and shows the real count. Top percent is `ceil(100 × people at or above this score / participant count)`, using the top of the tied group.
- The board shows that cohort’s participant count and average. Copy says this is not a national standing.
- One ranking entry per student per paper: the earliest eligible completion, ordered by submission time and then attempt id. Direct recording and reconciliation use that same rule, including when two submissions run together. A later recording cannot keep the slot, and an excluded first result is not replaced by a later attempt. A ranking error after the score is stored does not lose the exam. `student_reconcile_ranking`, and opening Rankings, retry with the same rule. Expiry auto-submit uses the same score and eligibility path.
- If the participation row cannot be locked while a competitive Past Paper is starting, the start returns `RANKING_BUSY` and rolls back the new attempt. The student can retry. A start that successfully reads “not participating”, or a repeat of a start that already exists for that client request id, keeps the existing behaviour.
- Leaderboards are inside the signed-in student portal and the rankings page is `noindex`. Responses contain nickname, rank, score and cohort display statistics. They do not contain email, full name, phone, student id, another student’s attempt id, profile photo or answer keys. The public id is the ranking entry id.
- Hiding an attempt in Progress does not change eligibility or the score.
- Leave rankings stores `last_withdrawal_at`. Joining again clears only the current withdrawal flag and does not clear that time. An attempt that started at or before it stays hidden if it is submitted or reconciled after the student joins again. Joining again does not unhide old entries and does not open a new first attempt for that paper. Pausing new papers does not hide entries already visible.
- The frozen nickname stays as the historical value. An authorised admin can redact the displayed nickname without rewriting it or the exam.
- Inactive accounts, pending deletion and attempts that are no longer submitted or auto-submitted drop off the public board. Admin exclusion is a ranking flag with a required reason and an audit row. It does not change the exam score or the submitted answers.
- Permission key: `rankings.moderate`. It requires `students.view`, is delegable, and is sort order 24. A sub-admin with only `students.view` cannot moderate.

### Local proof

`node scripts/local-050-academic-rankings-verify/run.mjs` replays the local migrations on disposable Postgres (port 55470) and passed 49/49 after `051`. That run covered consent, the launch cutoff, separate cohorts, the earliest eligible completion when recording of the first result fails and a later result is saved, reconciliation of that same slot, two simultaneous submits, retry, ties, Top percent, average, the five-person threshold, speed not changing rank, hidden Progress history, withdrawal then rejoining before submit and before reconcile, permission-checked exclusion and reinstatement with audit, nickname redaction, inactive accounts, mock and theory exclusion, expiry auto-submit, a lock timeout that still saved the exam, a participation lock timeout that left no attempt behind, an intentional noncompetitive start, automatic board selection with overview and papers list, and a student payload without private identity or answer keys.

Browser checks for the refined layout use the fixture pages: `/dev/student-rankings`, `/dev/student-dashboard` and `/dev/student-progress`. Those screens do not read the database. The bottom nav is still Home, Exams, Mock and Profile. There has been no signed-in walkthrough against a database.

Unit tests for rankings, permissions and dashboard navigation passed. `tsc --noEmit`, `npm run lint`, `npm run i18n:check` (4046 keys × 3 locales) and `npm run build` passed.

### Manual checks when you choose to publish

1. Apply `20261017120000_050_academic_rankings.sql` yourself. Do not edit earlier migrations. The launch time is the moment this file is applied.
2. As a super admin, grant `rankings.moderate` only to people who should hide or restore entries. Confirm a sub-admin with Students view alone cannot open moderation.
3. Sign in as a student. On Exams, confirm the ranking line before Start. Choose a nickname that is not the student’s name. Start an objective Past Paper and submit it.
4. Open Rankings from Progress. With fewer than five eligible students the card waits and shows the count. With five or more, confirm shared ranks, Top percent, the cohort average and the version note.
5. Submit the same paper again with a higher score. The ranked score stays the first one.
6. Hide that attempt in Progress. The ranking stays. Leave rankings, then join again. The old entry stays hidden. Submit the attempt that was already open, or reconcile one that finished while withdrawn. It stays hidden, and a new attempt on that paper does not replace it.
7. In Admin → Rankings, exclude an entry with a reason, confirm the exam score is unchanged, then reinstate it. Redact a nickname and confirm the attempt record still has the original frozen name.
8. Repeat the student screens in dark mode, EN/FR/IT, and at 360px and 390px.

Stop for review.

## Student motivation — streaks, weekly goals, achievements (17 October 2026)

Migration `supabase/migrations/20261017160000_052_student_motivation.sql`. Do not edit 001–051. **Nothing from 050 / 051 / 052 has been applied to the hosted database in this work.** Local only: no commits, pushes, deployments, remote SQL or paid calls.

### Required application order

1. `20261017120000_050_academic_rankings.sql`
2. `20261017140000_051_ranking_overview.sql`
3. `20261017160000_052_student_motivation.sql`

`052` depends on existing attempt/answer completion paths (and coexists with rankings). Apply after `051` when publishing. Keep all three unapplied remotely until you choose to publish.

### Scope shipped

- Current streak, best streak, weekly study goal (five distinct study days Mon–Sun), four starter achievements.
- Dashboard motivation strip + Achievements card (View all → accessible dialog). No new sidebar destination.
- Compact study timezone control in Settings (default Africa/Accra when unset).
- Not built: Weekly Activity League, XP, rewards, streak freezes, notifications, custom weekly goal settings.

Motivation never writes exam scores or ranking rows. Recording failures are swallowed via `motivation_try_record` so submissions still succeed.

### Exact qualification rules

A qualifying session is a **completed** objective Learn, Mock or Past Paper attempt with **≥ 5 qualifying answers**, counted once per `attempt_id`:

| Delivery | Qualifying answer evidence |
| --- | --- |
| Learn | `attempt_answers.checked_at` set by server check |
| Mock instant feedback | `checked_at` set by server check |
| Past Paper | Saved selection (`optionId`) present at submission (`answered_at`) |
| Mock results-at-end | Saved selection present at submission |

Excluded: theory, abandoned/in-progress, empty submissions, sessions with fewer than five qualifying answers, unsupported modes.

**Daily streak credit:** local calendar day of answer activity evidence inside that qualifying completed session — not the later clock time of lazy expiry finalisation. If `expires_at` is set and evidence is after expiry, evidence is capped at `expires_at`.

**Current streak:** consecutive credited days ending on today or yesterday in the student’s study timezone; otherwise 0. **Best streak:** longest consecutive run of credited days.

**Weekly goal:** “Study on 5 days this week” — distinct local days in the Monday–Sunday week, max one day credit per local day even if multiple sessions run that day. Progress bar capped at 100%. No custom goal UI in this slice.

**Achievements (persistent, retry-safe, `rule_version` + `earned_at`):**

1. `first_session` — one qualifying completed session.
2. `seven_day_streak` — seven consecutive qualifying days (current or best).
3. `hundred_questions` — 100 distinct objective `question_id`s answered in qualifying sessions (repeats do not inflate).
4. `consistency_bronze` — meet the five-day weekly goal in two consecutive **completed** calendar weeks (current incomplete week excluded).

“Next badge” is the first unearned badge with real progress; when all four are earned, the strip shows the completed state.

### Historical-data policy

Prospective only. `motivation_settings.launch_at` is set to `clock_timestamp()` when `052` is applied. **Each answer’s evidence timestamp** (`checked_at` or `answered_at`) must be on/after `launch_at` before it counts toward qualifying answers or distinct-question credits. An attempt with four pre-launch answers and one post-launch answer yields one qualifying answer and does not credit. No invented historical streaks or backdated awards.

### Reconcile and locks (hardening before rollout)

- Permanently ineligible completed attempts are written to `motivation_session_skips` and excluded from the next reconcile batch, so they cannot starve later missed qualifying credits behind the limit of 50.
- Motivation lock waits use a bounded `lock_timeout` of 3s (`motivation_set_lock_timeout`). `motivation_record_attempt` returns `busy` on lock failure (no skip). `motivation_try_record` still swallows errors so exam submission is never rolled back. Dashboard reconcile/summary catch lock failures and continue. Timezone updates raise `MOTIVATION_BUSY` instead of waiting unboundedly.

### Timezone transition rule

- Day/week boundaries use server timestamps interpreted in a persisted valid IANA `profiles.study_timezone`, defaulting to `Africa/Accra` when null/invalid.
- Each credited row freezes the `study_timezone` and `activity_day` used at credit time.
- Changing timezone updates the preference for **future** credits only; past `motivation_day_credits` / session credit days are never rewritten, so credit cannot duplicate by shifting the map of old UTC instants onto new local dates.

### Dashboard integration

- Live: `student_motivation_summary` (light bounded reconcile of up to 50 uncredited, non-skipped attempts, then indexed reads). Fallback learning-summary strip if the RPC is missing.
- Fixtures (not DB): `/dev/student-dashboard` (populated motivation) and `?motivation=0` (empty). Academic stats remain on Progress.
- EN / FR / IT keys under `student.motivation` and Settings timezone strings.

### Local proof

| Check | Result |
| --- | --- |
| Isolated DB | `node scripts/local-052-motivation-verify/run.mjs` — **25/25** (prior suite plus: spanning-launch 4+1 answers not credited / no question credits from that attempt; 50 permanent skips then reconcile of a missed qualifying credit; record `busy` under attempt lock timeout; timezone `MOTIVATION_BUSY` under profile lock) |
| Unit | `src/lib/student/motivation/motivation.test.ts` — **4/4** |
| i18n | `npm run i18n:check` — **4092 keys × 3** |
| Lint | `npm run lint` — pass |
| Typecheck / build | `npx tsc --noEmit` and `npm run build` — pass |
| Broader unit run | **419 pass / 2 skipped / 0 fail** |

### Integration gap

There has been **no signed-in completion → live dashboard walkthrough** against a database with `052` applied (hosted or long-lived local). Fixture pages prove layout only. Use the isolated verify script plus a manual Learn/Past Paper submit after you apply `052` locally if you want end-to-end UI confirmation.

### Manual checks when you choose to publish

1. Apply `050` → `051` → `052` yourself. Do not edit earlier migrations. Motivation `launch_at` is the moment `052` is applied.
2. Confirm Dashboard shows the motivation strip and Achievements (not invented numbers). Progress still shows academic statistics.
3. Complete a Learn session with five **checked** answers; confirm streak/day credit. Confirm a Learn submit with only saved (unchecked) selections does not credit.
4. Complete a Past Paper with five selections; confirm credit and that percentage/ranking are unchanged.
5. Two qualifying sessions on the same local day: weekly goal increases by at most one day.
6. Change study timezone in Settings; confirm past day credits stay frozen and new activity uses the new zone.
7. Open Achievements → View all; confirm earned / in progress / locked and Next badge progress. EN/FR/IT, dark mode, 360/390px, keyboard and reduced motion.

Stop for review.

## Student experience polish — watermarks and completion celebration (19 October 2026)

Local UI polish only. No migration edits, commits, pushes, deployments, remote SQL or paid services. Dashboard layout, scoring, answer saving, timers and ranking rules are unchanged.

### Watermarks

- Reuses the existing `StudentExamWatermark` + `studentExamWatermarkHost` (profile full name from the server). No second implementation and no extra personal fields.
- Wired into Learn/practice sessions (previously Mock/Past Paper only), objective results review bodies, and theory results cards. Question content, options and explanations sit above the decorative layer (`questionSurface` / `reviewReading`) so clicks, keyboard focus and readability stay intact.
- Density, placement and branding match the Exams/Mock watermark CSS (desktop dual placement, mobile column, dark-mode opacity).

### Completion celebration (approved dialog overlay)

Recreated against the approved gold-trophy reference as a centred Dialog overlay over the live results page (not a flattened screenshot). Local only — no commits, pushes, deployments, remote SQL or migrations.

- **Chrome:** Shared accessible `Dialog` (`chrome="bare"`) with focus trap, Escape, focus restoration, floating close, translucent navy blurred backdrop (`backdropClassName`). Results page remains underneath; score summary is not replaced by a second inline celebration.
- **Artwork:** Original local SVG `public/brand/celebration-trophy.svg` (gold cup, emerald ribbons, soft halo, stars). Licence note in `public/brand/CELEBRATION_TROPHY_LICENSE.txt`. No remote hotlinks or emoji substitute.
- **Copy / data:** “Session complete!” / “One more step towards your goals.” / `{subject} • {mode}` (Learn default mode label “Quick Practice”; Mock/Past Paper use their real timing/badge labels) / green ring with actual % / “{correct} of {total} correct” / navy “View my results” with arrow. Expiry: “Time’s up” + saved-answers lede. Empty: neutral, no invented score. Theory awaiting assessment still has no objective celebration.
- **Motion (CSS only):** backdrop ~200ms fade-in; dialog scale/up ~300ms; trophy one bounce then settle; short gold/green/navy particle burst (~1.4s, no loop); ring fill ~800ms; auto-dismiss ~4s with thin progress bar. Pause auto-dismiss on pointer hover; cancel on keyboard/touch interaction inside the dialog. Reduced motion: static dialog + ring, no bounce/confetti/auto-dismiss; manual close only; no countdown announcements.
- **One-shot:** Still only after server-confirmed submit/expiry via `markResultsCelebration` / `consumeResultsCelebration`. Refresh, Back, historical opens and remounts do not replay. Failed submit does not mark.

**Honest visual diffs vs approved reference:** original SVG trophy is close but not pixel-identical (ribbon ends and star shapes are slightly simpler); auto-dismiss progress bar is a thin bottom track rather than an ultra-subtle edge hairline; Learn celebration meta uses “Quick Practice” to match the reference while the results badge still says “Untimed practice”. No animation recording was captured in tooling (static screenshots only).

### Small dashboard / results fixes

- Results review chips: All / Incorrect / Unanswered with live counts and immediate filtering; original numbering and `<details>` expansion preserved; primary next action remains Practise again.
- Achievements card: only the actual next badge is labelled “Next”; other progressing badges say “In progress”.
- Streak hint: “A little practice each day adds up.” (EN/FR/IT).

### Local proof

| Check | Result |
| --- | --- |
| i18n | `npm run i18n:check` — **4109 keys × 3** |
| Typecheck | `npx tsc --noEmit` — pass |
| Lint | `npm run lint` — pass |
| Practice fixture tests | `fixtures.test.ts` / `types.test.ts` — pass |
| Build | `npm run build` — pass |

**Fixture demos (not database-backed):**

- `/dev/student-practice/results?celebrate=1&hold=1` — Social Studies, 80%, 4 of 5, forced celebration held open for visual QA.
- `/dev/student-practice/results?celebrate=1` — same fixture with ~4s auto-dismiss.
- Add `&theme=dark` for dark mode. Screenshots under `docs/screenshots/celebration-dialog-*.png`.

**Gap:** no signed-in browser walkthrough against a live database in this pass — confirm submit → celebrate-once → refresh quiet manually when reviewing. No short motion recording (tooling limited to stills).

### Manual checks when you review

1. Finish a Learn session: celebration dialog once; refresh/Back does not replay; results stay behind the overlay then remain after dismiss.
2. Open historical results: no celebration; chips filter Incorrect/Unanswered with real counts.
3. Expiry auto-submit (Mock/Past Paper): “Time’s up” messaging; score still from the server.
4. Theory results: watermark on responses; no objective trophy celebration while awaiting assessment.
5. Hover pauses auto-dismiss; keyboard/touch cancels it; Escape / close / “View my results” dismiss immediately with focus restored.
6. EN/FR/IT, dark mode, 360/390px, reduced motion (static trophy/ring, manual dismiss only).

Stop for review.

## AI Tutor foundation — knowledge storage and retrieval (21 October 2026)

Migration `supabase/migrations/20261021120000_053_tutor_knowledge.sql`. Do not edit 053–065. **053–065 are applied on the hosted database. Do not apply them again.** Embeddings stay off.

053 does not read rankings or motivation tables. Do not apply 053 again.

### What this slice reuses

- Admin permissions `content.view`, `content.edit` and `content.publish`, checked again inside the database functions.
- `has_active_entitlement` for student retrieval. An inactive student is refused. A student with no current trial or subscription receives an empty result.
- `admin_write_audit` for save, approval and withdrawal. The audit metadata does not store section text.
- Subjects as the subject key. The shared Ghana question bank is not a fallback. A request for one country, curriculum, subject, level, language or version never returns another.
- `ai_usage_logs` and `subscription_plans.ai_daily_limit` stay as they are. This slice does not write a usage row and does not call `AiProvider`. A future model call should log feature `tutor` there. Theory-marking runs stay separate and are not tutor knowledge.
- Passage text is reference data. The future system instruction is the fixed string `TUTOR_SYSTEM_BOUNDARY`. Document text is never copied into it.

### What is stored

One source is a country, curriculum code, subject, level code, language (`en`, `fr` or `it`), document title and resource kind. Kinds are `syllabus_objective` and `teaching_explanation`. A syllabus states an objective. It is not a teaching explanation.

Each source has versions in `draft`, `approved` or `withdrawn`. Only one draft and one approved version can exist at a time. Approving a second version is refused until the current approved version is withdrawn. Withdrawn text stays in the database and is absent from later retrieval. Approved section text cannot be edited. Provenance is a public citation label, an optional staff note, and an optional `https` address that is stored and not fetched. Acquisition is `manual` only.

Sections keep a label, order and page range. A citation uses those fields. A missing page stays null. It is not invented.

`content_sha256` is the revision of the provenance label, the staff note, the source address and the section bodies. The first save of a draft sends no revision. Every later save must send the hash currently stored. Approval must send the hash the publisher reviewed. A mismatch raises `TUTOR_STALE` with SQLSTATE `P0001` and does not write, so a concurrent edit cannot be approved unseen.

Answer keys, marking guides, unapproved suggested solutions, theory AI suggestions and student identity are not columns of these tables and are not searched.

### Locking

Saving, approval and withdrawal all lock the source row, then the version row, and re-read status and content after both locks. `lock_timeout` is 3 seconds. `lock_not_available` and `deadlock_detected` become `TUTOR_BUSY` with SQLSTATE `P0001`, so the caller does not receive a retryable class-40 error. Approved section text remains immutable.

### Retrieval

The method is `lexical_overlap_v1`. Migration `supabase/migrations/20261022220000_063_tutor_retrieval_quality.sql` replaces the token and excerpt rules from 053. It still counts shared words after the same stop list. It also keeps `pi`, `ln` and a letter-plus-digits form such as `x2` from `x^2` or `x²`, and it keeps a trailing `s` on a word of five or more characters so `plant` finds `plants`. A section heading counts as well as the body. **It is not semantic search.** It does not use embeddings or a model. A paraphrase that does not repeat a stored word still does not match.

Caps: 500 characters in the query, 12 query words kept longest first, 4 passages, and at most 700 characters around the first matched word. The page numbers still describe the stored section. They are not a new page for the excerpt. If more than four sections match, the result says so. A matching passage does not prove that an answer is correct. `answer` stays null and `answerVerified` stays false. A syllabus objective is still not used as a teaching explanation.

Students call `tutor_retrieve_knowledge` only. They cannot select the tables, read drafts, or approve anything. `anon` and `service_role` have no table grant. Server actions in `src/lib/admin/tutor-knowledge-actions.ts` repeat the permission check before the same functions.

### Future response contract

`assembleTutorResponse` builds the contract from retrieved passages only.

- `citations_available` and `citationsMatchScope: true` when at least one citation matches the requested scope and the requested kind (a teaching explanation for teaching, a syllabus objective for an objectives question). That match only means the passage was approved for that country, curriculum, subject, level and language. It does not show that an answer is correct, complete or curriculum-aligned.
- `insufficient_evidence` with an empty citation list when nothing approved matches, the student is not entitled, or the only match is a syllabus objective and the request is for teaching (`syllabus_only`). The syllabus can be listed as context. It is not sent to a future model as the answer.
- `answer` is always null and `answerVerified` is always false. No citation is added that was not retrieved. `semanticSearch` is false. The contract does not have a `curriculumAligned` field.

### Admin source desk

Migration `supabase/migrations/20261021140000_054_tutor_source_desk.sql` is the applied desk migration. It depends on 053 and does not edit 001–053. Its list function is `admin_list_tutor_knowledge(text, text, uuid, text, text, text, text, text)`. It returns `{ items }` and stops at 100 rows. That signature is what the hosted database has. Do not change the file again.

Pagination is `supabase/migrations/20261021160000_055_tutor_source_list_pages.sql`. It drops that eight-argument function and creates one ten-argument function, with `p_limit` defaulting to 20 (maximum 100) and `p_offset` defaulting to 0. The result is `{ items, total }`. An eight-argument call still works through those defaults. The two signatures are not left in place together, so PostgreSQL cannot treat an eight-argument call as ambiguous. Rows are ordered by title, or by filename when a staged file has no title, and then by source id, or by original id for a file that is not linked yet. The page and the JSON array use that same order. When several files are linked to one source, the list keeps the newest `created_at`, and the greatest id when those times are equal. 055 does not change tables, rows, or the other desk functions.

The desk is at `/admin/tutor-sources`. `content.view` lists and reads. `content.edit` stages a file and saves a draft. `content.publish` approves and withdraws. No new permission was added.

The library shows the title, one short subtitle, search, subject and status, with kind, language, country, curriculum and level under More filters. Search waits about 300 ms and keeps the current rows until the newer result arrives. Filters live in the URL. The screen shows the real range and only a previous or next page that exists. That paging needs 055.

Add and review stay on one editor. Document shows the file, title, subject, material type, source or publisher, curriculum, country, level and language. Country starts as Not selected and is stored as null until the admin chooses one. Review shows that metadata as a compact summary with Edit details, then the extracted sections and their page references. The metadata form is not repeated there. Save and continue saves first and then opens Review. The Document and Review steps can also be opened without saving, and the typed values stay. Edit details does the same. A link away from the editor asks Stay or Discard in the shared dialog. Closing or reloading the tab still uses the browser warning.

A save that still misses an approval field stays on the staged file. Review names that field, and the banner repeats it, so a saved file does not look ready for approval. A save with every required field writes that same draft onto the file and then runs the existing conversion for the revision just stored. A new PDF opens on Review extracted text. The button there is Save reviewed draft. One click saves that revision and converts it through the existing promote flow. A text file still converts on the first complete save, and its button stays Save draft. The editor opens the resulting source at `/admin/tutor-sources/[sourceId]`. Approve is shown only to a publisher looking at that clean saved revision. The conversion does not approve the draft. A stale revision, an unreviewed replacement, a missing permission and a server error stay blocked and name that reason.

One primary action is shown: Save and continue when the text can be saved, Save draft for incomplete work, Approve on a clean saved draft, or Back to sources after approval. Save correction draft remains available on an approved version. That correction does not publish and does not replace the approved version. Approval of the correction is refused with `TUTOR_APPROVED_EXISTS` until the approved version is withdrawn. Withdrawal is in More actions and uses the shared confirmation dialog with a reason of at least 8 characters.

Each editable draft section has a remove button named with the section. A blank section added on this page is removed immediately. Any other section asks in the shared dialog first. The removal stays on the page until Save succeeds, and the other sections keep their page references. Approved sections have no remove button. Changing them requires the correction draft.

Test source search stays collapsed under that name. It uses the saved country, curriculum, subject, level, language and material type of the open document. It does not ask for those details again. While a search is running the panel says Searching, and Save and Approve stay available. A match shows the source title, the section and the genuine page reference. Other results say no matching approved content, or that the saved scope has no approved content. A failure says Search failed and offers Retry. The server logs `[tutor-source-search]` with the error code and message, not the query. A draft or withdrawn document says that this text is not included, because only approved sources are searched. `answer` stays null and `answerVerified` stays false. Approved sources can be retrieved by the tutor. They are not added to exams.

The shared admin sidebar hides its scrollbar with `scrollbar-width: none` and still uses `overflow-y: auto`. Focusing a navigation item scrolls it into view. The mobile drawer uses the same navigation.

An original file is UTF-8 `.txt` or `.md`, or a PDF with selectable text. The limit is 1,500,000 bytes and, for a PDF, 40 pages. Extraction stops after 8 seconds. A PDF that would need more than 40 sections, or more than 320,000 characters of extracted text, is refused whole. A page longer than 8,000 characters is split into explicit parts of that same PDF page. Nothing is dropped to fit the cap. The bytes stay in `tutor_knowledge_originals`, which has no grant to `public`, `anon`, `authenticated` or `service_role`. A PDF of at most 1.5 MB and 40 pages still stays in `original_bytes`. A larger curriculum PDF, from 1,500,001 bytes up to 10 MB and 400 pages, is not sent through the server action. The browser uploads it with a one-object signed URL into the private bucket `tutor-curriculum-originals`. The database row stores the checksum, size, page count and storage path. The admin then extracts one contiguous range of at most 40 PDF pages. That range becomes a normal original whose text is in `extraction_text`, with `original_bytes` null and the parent file id recorded. Page 41 stays page 41. An overlapping range is `TUTOR_DUPLICATE`. Repeating the same range returns the existing original and does not replace approved text. Its extracted text is stored in `extraction_text`, and admin corrections stay in the workspace or the draft. Reading a PDF returns that extraction. It does not decode the PDF as UTF-8. Staging and reading go through security-definer functions. Text files still use `admin_stage_tutor_original`. PDFs use `admin_stage_tutor_pdf_original` and `admin_replace_unlinked_tutor_pdf_original`, each with a server seal argument, so the older two-argument stage is not overloaded. The seal is an HMAC over the file hash and the extraction. It is not the service-role key. The table `tutor_pdf_extraction_seal` has no grant to `public`, `anon`, `authenticated` or `service_role`. A direct authenticated call that supplies different text, or a seal made without that secret, is `TUTOR_FORBIDDEN`. A call before the secret exists is `TUTOR_UNAVAILABLE`. The server checks `content.edit` before it extracts, then signs the extraction it just read. The audit row stores that signed-in admin, not a service account. Extraction stops when the 8 second deadline passes: the in-flight page read is aborted and the PDF.js task is destroyed. More than 20,000 text items refuses the whole file. Neither bound drops the extra text and continues. The list and the audit row store the filename, size, hash, mime type and note count. They do not store the bytes, the PDF, or the section text. A trigger refuses a change to the bytes, the hash, the filename, the extraction or a second source link. A PDF can be linked only after its extraction has been saved. The upload checks the bytes as well as the extension: the file must start with `%PDF-`, and an encrypted, malformed, scanned or unsupported PDF is refused with its own message. Embedded content is not executed. OCR is not part of this slice.

A PDF opens on Review. The suggested title comes from the filename only. Country, curriculum, subject, level, language and publisher stay empty until the admin enters them. Columns or a table add a review warning and do not claim the printed reading order. An empty page is named and does not become a section. A file whose pages are all empty is refused as scanned. The label says “PDF page N”. That number is the page position in the file, not a number printed on the sheet. The stored marker is `--- pdf-page N ---`. The older `--- page N ---` marker is still only a printed page in a text file.

Page numbers in a text file come only from lines such as `--- page 2 ---` or `--- page 2-3 ---`. A missing marker, or a range that cannot be a page, stays blank. The extractor does not choose syllabus or teaching. The admin does. A syllabus objective and a teaching explanation remain different sources.

Save sends the revision last loaded. The first save of a draft sends no revision. A correction of an approved version also sends no revision, so 053 creates a new draft and leaves the approved row unchanged. Approval sends only the hash on screen, and only when the form has been saved. `TUTOR_STALE` keeps the unsaved edit and offers Load latest. The screen does not approve again with a newer hash.

The retrieval preview lists approved passages from `lexical_overlap_v1` through `previewTutorDeskFlow` and `admin_list_approved_tutor_sections`. When the open document has a material type, only that type is shown. It is labelled as matched passages. `answer` stays null and `answerVerified` stays false. It is not a model reply. No new migration was added.

### Local proof

| Check | Result |
| --- | --- |
| Isolated database, 053 | `node scripts/local-053-tutor-knowledge-verify/run.mjs` — **60/60** on disposable Postgres (port 55473). Approval, withdrawal, scope, permissions, concurrent save against approval, stale drafts, immutable approved text, and `TUTOR_BUSY` / `TUTOR_STALE` as `P0001`. |
| Isolated database, 054 then 055, 056, 057 and 058 | `node --experimental-strip-types scripts/local-054-tutor-source-desk-verify/run.mjs` — **74/74** on disposable Postgres (port 55474). 057 is applied after 056, and 058 is applied after 057, on that same disposable database. 058 is applied on the hosted database. Do not apply it again. The owner previously applied 057 to the hosted database. The object map in that script is not Storage verification. It only checks the database and the upload orchestration around it. A viewer cannot reserve a file. A bad header leaves no row and no object. The committed row stores the editor, the checksum and 60 pages. A separate row accepts 385 pages and stores a range ending at page 385. A row of 400 pages stores a range ending at page 400. Page count 401 is refused by the table check and by the commit function. A range ending at page 401 is refused by the range check. Pages 41–60 stay page 41, an overlap is `TUTOR_DUPLICATE`, a forged range seal is `TUTOR_FORBIDDEN`, the approved extraction is unchanged when that range is repeated, and aborting a pending upload removes the row. A direct editor call before the extraction seal exists is `TUTOR_UNAVAILABLE`. After the seal is set only in that disposable database, a viewer with a real seal is `TUTOR_FORBIDDEN`, and an editor who sends forged text with a seal for different text is `TUTOR_FORBIDDEN`. The authenticated role cannot call `tutor_pdf_extraction_matches` or read the seal. The server commit function, which is what the upload action calls after `content.edit`, stores the extraction it just read. The original bytes match the file, the stored actor is the editor, and the audit row does not contain the text or the seal. Replacing an unlinked PDF the same way keeps the new extraction and refuses a forged replacement. A two-page synthetic PDF with an accent and two columns keeps its original bytes, stores the extraction separately, and records a layout note. A viewer cannot stage it. The text stage function and an empty extraction are refused. Changing the stored extraction is `TUTOR_IMMUTABLE`. The audit row does not contain the file text. Conversion before the extraction is saved is `TUTOR_REVIEW`. An incomplete save stays unlinked, and converting the completed form against that revision is `TUTOR_STALE`. Saving the reviewed text and converting reloads PDF pages 1 and 2, including PDFMARKER on page 2, and the original bytes are unchanged. Approving that hash makes the page searchable. A different hash is `TUTOR_STALE`. An incomplete staged file stays unlinked. Completing it through `promoteTutorWorkspaceFlow` — the function the save action calls after the permission check — writes that draft, converts that revision, reloads the source, approves it, and finds the section with its real pages. Converting the completed form straight against the incomplete revision is refused. The database is built through the original eight-argument 054, a staged file is listed without a total, and a ten-argument call does not exist. 055 is then applied on that same database. One ten-argument function remains, the staged file is still there, an eight-argument call returns `total`, a page past the total is empty, and execute stays with `authenticated`. Five sources with one title and five unlinked files with that same filename are paged two at a time: each row appears once, and repeating the requests returns the same order. The newest linked file is chosen by `created_at`, then by id when the times match. 056 is applied on that same database. An incomplete draft is stored with a null country, subject and provenance, and reading it back returns the same title, text and revision. A second save without that revision is `TUTOR_STALE`. A viewer cannot save or delete. Replacing an unlinked file keeps the typed title, clears the stored sections, marks the extraction unreviewed and changes the revision. Reload of that file uses the new file text. Replacing a linked original is `TUTOR_PROTECTED` and the bytes stay. Conversion of an older workspace revision is `TUTOR_STALE` and the newer text stays. Conversion before the extraction is saved is `TUTOR_REVIEW`. A conversion that fails inside the draft save leaves the file unlinked and the workspace in place; saving the reviewed text and converting again links one draft and removes the workspace. There is no public discard function. Save and Test source search in this run call `saveTutorWorkspaceFlow`, `convertTutorWorkspaceFlow` and `previewTutorDeskFlow`, which are the functions the server actions call after the permission check. An approved passage is returned. A draft whose text contains “blocked drains” is not returned. Saving that draft without its accidental section changes the revision, leaves pages 4–5 on the remaining section, and removes the accidental text. After approval, a teaching search for “blocked drains” returns “Synthetic drain note” with pages 4–5 and does not return a syllabus section that uses the same words. A query with no shared words returns no passages while approved content still exists. A failed search returns an error and the server log contains the database message but not the query. Those synthetic sources are withdrawn afterwards, so the later empty-scope check still passes. A scope with no approved text returns an empty result. A request without a subject does not call the database. After withdrawal, the approved-section list for that scope is empty. Deleting the replacement twice returns deleted and then already_removed. A withdrawn source is refused. A never-approved draft is deleted. A direct delete of a preserved original is still refused. A delete that waits on a held source lock returns `TUTOR_BUSY` and keeps the draft; approving that draft then returns `TUTOR_PROTECTED`. The earlier desk checks still pass: private bytes, reload with a blank page, stale save, approval of the displayed revision, immutable approved text, a correction draft, preview of the approved passage only, withdrawal, and audit without the file text. |
| Unit tests | Tutor knowledge tests — **42/42**. A page range keeps PDF page 41, and a whole file over 40 pages is still `too_many_pages`. A 385-page file is accepted and pages 346–385 keep page 385. A 401-page file is refused. A 400-page file is accepted. An unauthorised curriculum upload does not reserve a file. A file that is not a PDF is removed. The curriculum seal changes when the page count changes. A busy commit does not delete the stored original. Reconciling a ready file removes only the leftover upload object. Required marks follow the approval rules. Page fields, the source URL and staff notes stay unmarked. A valid https address satisfies attribution. Extraction aborts a hanging page read when the deadline passes, and a page over 20,000 text items is refused without reading the next page. A commit without `content.edit`, or without the server seal, does not call the database. |
| Typecheck | `npx tsc --noEmit` — pass |
| Lint | `npx eslint` on the tutor editor, desk actions, PDF commit and extraction — pass |
| Localisation | `npm run i18n:check` — **4328 keys × 3** |
| Build | `npm run build` — pass. The route `/admin/tutor-sources/curriculum/[fileId]` is included. The server-action body limit remains 12 MB. |

The browser check for this correction used the in-memory fixture at `/dev/admin-tutor-sources/edit?filled=1` in French. It is not a database-backed browser check. Switching to Review before saving kept the form values. A blank new section was removed without a dialog. Removing Roots opened the shared dialog; Cancel kept it, and confirming removed it only on the page and showed Unsaved changes. Document still showed the same title and publisher. Cancel on the editor opened Stay (`Rester`) and Discard (`Abandonner`); Stay kept the edit. Search on the draft said the document is not included and that no approved content exists for the saved scope. The failure query showed Search failed and Retry, and Save draft stayed enabled. After save and reload, Roots was gone and Leaves kept Pages 2–3. Approval showed Approved and Back to sources, with no second Approve button and no remove button. Search for “plants food” showed Synthetic plant note, Leaves and Pages 2–3. “zzzzunique” showed no matching approved content. The hosted Next.js server actions were not run against the disposable database because they use the hosted session. The isolated script calls the same search and save functions those actions call after the permission check.

The PDF screen check used the in-memory fixture at `/dev/admin-tutor-sources/edit?pdf=1` in French. It is not the database proof above and it does not upload a file. The step said Review extracted text, and the button said Save reviewed draft. One click showed Draft saved and Approve this revision. The text fixture at `/dev/admin-tutor-sources/edit` still says Review and Save draft. The hosted upload action was not called.

Migrations 053–056 were not edited. PDF storage is `supabase/migrations/20261022100000_057_tutor_pdf_originals.sql`. The owner has applied 057. The owner’s application test passed for PDF upload, reviewed save, approval and source search. This workspace did not repeat that hosted test.

An editable source shows `* Required for approval. You can save an incomplete draft.` as soon as the form opens, in English, French and Italian. The asterisks come from `tutorRequiredMarks`, which uses the same approval rules as save and approval. Document title, subject, material type, source or publisher, curriculum, country, level, language, section title and section text are marked. A valid https address removes the publisher asterisk. Page references, the source URL and staff notes are unmarked. The inputs do not use the browser’s `required` attribute, so Save draft can still store an incomplete file. Save and continue, Save reviewed draft and Approve still show the existing field message and focus the first invalid field.

### What you need to supply or confirm

1. The first real documents, as UTF-8 `.txt` or `.md`, or a PDF with selectable text. A text file uses a `--- page N ---` marker where a printed page should be cited. A PDF page label is the file position, not a printed folio. Word and DOCX files are not extracted. A scanned PDF is refused. For each file: country, curriculum code, subject, level, language, title, whether it is a syllabus objective list or a teaching explanation, and a provenance sentence. The platform will not download these or invent those fields from the file.
2. Syllabus files and teaching notes as separate sources. A syllabus alone will not be treated as enough to teach.
3. Which country and curriculum pairs the tutor may use. Retrieval does not fall back to Ghana or to the shared question bank.
4. Any level or curriculum beyond the named selectors. The screen offers WASSCE, BECE, SHS and JHS, with human labels. A saved value outside that list still appears, but it is not offered as a new choice.
5. Whether any source language other than English, French or Italian is required.
6. Who should hold `content.publish`. Those people can approve and withdraw tutor sources. `content.edit` can stage files and save drafts. `content.view` can read drafts and originals.
7. Whether looking up approved passages should stay outside the daily AI allowance. This slice does that: `ai_daily_limit` applies when a future tutor call uses a model, not when it only retrieves text.

### Remaining limitations

- Text files, Markdown, and small PDFs with selectable text. A small PDF is at most 1.5 MB and 40 pages and is stored in the database. A curriculum PDF is at most 10 MB and 400 pages and is stored as a private object. Each extraction is still at most 40 pages, 40 sections, 8,000 characters in a section, 320,000 characters, 20,000 text items, and 8 seconds. The page read is aborted when the time runs out. No OCR, no Word extraction, and no invented printed page number. A column or table is flagged for review. Both PDF paths use `TUTOR_PDF_EXTRACTION_SEAL`. That value is not in the migration. The hosted signed upload has not been run.
- The preview is shared-word matching. It is not semantic search and it is not a verified teaching response.
- A correction is a new draft. It cannot be approved while an approved version of that source still exists. Withdraw the approved version first.
- A small original, including a PDF of at most 1.5 MB, stays in the locked table. A curriculum PDF above that size stays in the private bucket `tutor-curriculum-originals`. Its range row stores the extraction, not the PDF bytes. The isolated check uses a memory store. Hosted Storage was not called.
- Before 055, the list returns at most 100 sources and has no page total. After 055, the library pages 20 sources at a time and one request can ask for at most 100. The preview still reads at most 40 approved sections in one scope.
- No student chat, voice, model call, AI scoring or adaptive learning.

### Real curriculum files

The four PDFs are in `local-documents/curriculum/`. That folder is gitignored. The files were not uploaded, approved, or modified. A whole-file import still returns `too_large` from `prepareTutorOriginal`, and `extractTutorPdf` without a page range still returns `too_many_pages`. The item and layout counts below are from the earlier full read of English, General Science and Social Studies. Mathematics was replaced and read again later on 22 October 2026, so those older Mathematics counts are not repeated here. The fresh cover and range results are in the next section.

| File | Bytes | Pages | Text items | Empty pages | Layout-flagged pages | Estimated sections | Whole-file result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| English-Language-Curriculum.pdf | 2,944,948 | 217 | 20,882 | 1 | 212 | 216 | `too_large`, then `too_many_pages` |
| Mathematics-Curriculum.pdf | 7,844,946 | 385 |  |  |  |  | page count accepted; a range is required |
| GENERAL-SCIENCE-Curriculum.pdf | 2,098,363 | 118 | 11,871 | 1 | 111 | 117 | `too_large`, then `too_many_pages` |
| Social-Studies-Curriculum.pdf | 2,101,106 | 113 | 13,067 | 1 | 104 | 112 | `too_large`, then `too_many_pages` |

The earlier full read of the three September 2023 files finished in 1.6–2.6 seconds. English passes 20,000 text items across the whole file. A 40-page range of each of those three files fits the section and time limits.

The cover pages name Republic of Ghana, the Ministry of Education, and NaCCA. English Language, General Science and Social Studies are each titled “Curriculum for Secondary Education (SHS 1–3)” and dated September 2023. The Mathematics file now on disk is also titled “Curriculum for Secondary Education (SHS 1–3)” and dated September 2023. Page 3 of each file mixes several titles into one extracted page. Those collisions are reading-order problems, not a basis for choosing a cohort. The General Science file does not contain the words “integrated science”. It must not be stored as Integrated Science, and none of these syllabuses should be stored as teaching notes.

The layout detector used by upload marked most pages. That warns an admin to check reading order. It does not prove that every page is a table.

### Curriculum range import

Migrations 058, 059 and 060 are applied on the hosted database. Do not apply them again. The server-action body limit stays 12 MB. A large PDF is not posted as form data.

A file of at most 1.5 MB still uses the existing text or PDF stage. A PDF above 1.5 MB and at most 10 MB is reserved by `admin_reserve_tutor_curriculum_file`, uploaded to `tutor-curriculum-originals/{id}/original.pdf`, then checked on the server for the `%PDF-` header, size, checksum, encryption and page count. More than 400 pages is refused. A file of 400 pages is accepted. A failed check deletes the pending row and the object. A ready row is not deleted. The same extraction seal signs the file and each range. A forged seal is `TUTOR_FORBIDDEN`. The admin chooses the first and last PDF page. The stored marker remains `--- pdf-page N ---`. Repeating that range returns the same original. An overlap is `TUTOR_DUPLICATE`. Approval is still a separate publisher action.

`Mathematics-SHS-Curriculum.pdf` is not in `local-documents/curriculum/`. The Mathematics file there is `Mathematics-Curriculum.pdf`, rewritten 22 October 2026 at 11:49 UTC. It is 7,844,946 bytes. SHA-256 is `6c0b53dc3c8b58a0743e3c9883578291f2b01d6f6072e352014f30eb4c6c2cfa`. The file has 385 pages. The product page check now accepts it. An extraction with no page range still returns `too_many_pages` because one request stays at 40 pages. Pages 301–340 extract as 40 sections and keep page 301. Pages 346–385 extract as 40 sections and keep page 385. A request for pages 361–400 returns `range` because this file ends at 385. Both reads set the layout warning. Page 1 extracts as “MATHEMATICS”, “CURRICULUM FOR SECONDARY EDUCATION (SHS 1 - 3)”, “NATIONAL COUNCIL FOR CURRICULUM & ASSESSMENT”, “MINISTRY OF EDUCATION”, “REPUBLIC OF GHANA”, “SEPTEMBER 2023”. Page 2 has no selectable text: a one-page read returns `scanned`, and pages 1–40 record `empty:2`. Page 3 extracts “MATHEMATICS”, “COMMON CORE PROGRAMME”, “CURRICULUM FOR SECONDARY EDUCATION (SHS 1-3)”, and also “PHYSICAL AND HEALTH EDUCATION”, “BASIC 7 – 10”, “SEPTEMBER 2020” and “September, 2023”. Pages 1–40 fit in 39 sections and keep page 40. Pages 1–39 and 1–38 also fit. Pages 41–80 fit in 40 sections and keep page 41. Each of those reads set the layout warning. None of this file was uploaded by the later page inspection. The owner has since stored pages 301–340 in the admin desk. That stored extraction was compared with a one-page render of the same file.

PDF page 301 is one text column in the right half of a two-column frame. The extracted sentences match that column. The round bullets on the page are stored as `ȉ`, and the text also contains U+0003, which appears as a box in the editor. The footer prints 299. PDF page 335 prints 333, 336 prints 334, 337 prints 335, 338 prints 336, 339 prints 337, and 340 prints 338. The angle, triangle, multiplication, therefore and degree signs in the selectable lines are present in the extraction, with spaces inserted around them. A half on page 336 is stored as `1/2`.

The circle drawings on pages 335–340 are not in the text. Page 335 says to consider the figure below, and that figure is on page 336. Page 340’s second drawing labels angles β and α; those labels are not in the extracted sentence. Page 339 is a two-column table. The extraction joins `3.3.1.LI.3` with `3.3.1.AS.3` and then inserts “Level 1 Recall”, “Level 2 Skills of conceptual understanding”, “Level 3 Strategic reasoning” and “Level 4 Extended critical thinking and reasoning” into the left-hand sentences. That is a reading-order failure. The layout warning is warranted there. The plain text does not reconstruct that table.

Opening a PDF section now shows that one rendered page beside the editable text. On a narrow screen the same pair is behind Original and Extracted text tabs. The picture is loaded for the open page only, after `content.view`, and a page outside the stored range is refused. The bucket is unchanged. Saving still writes a draft revision and does not replace the stored extraction or approve it. The hosted preview uses migration 059, which is applied. A page outside the stored range is still refused.

PDF page 301 is one text column in the right half of a two-column frame. The extracted sentences match that column. The round bullets on the page are stored as `ȉ`, and the text also contains U+0003, which appears as a box in the editor. The footer prints 299. PDF page 335 prints 333, 336 prints 334, 337 prints 335, 338 prints 336, 339 prints 337, and 340 prints 338. The angle, triangle, multiplication, therefore and degree signs in the selectable lines are present in the extraction, with spaces inserted around them. A half on page 336 is stored as `1/2`.

The circle drawings on pages 335–340 are not in the text. Page 335 says to consider the figure below, and that figure is on page 336. Page 340’s second drawing labels angles β and α; those labels are not in the extracted sentence. Page 339 is a two-column table. The extraction joins `3.3.1.LI.3` with `3.3.1.AS.3` and then inserts “Level 1 Recall”, “Level 2 Skills of conceptual understanding”, “Level 3 Strategic reasoning” and “Level 4 Extended critical thinking and reasoning” into the left-hand sentences. That is a reading-order failure. The layout warning is warranted there. The plain text does not reconstruct that table.

Opening a PDF section shows that one rendered page beside the editable text. On a narrow screen the same pair is behind Original and Extracted text tabs. The picture is loaded for the open page only, after `content.view`, and a page outside the stored range is refused. The bucket is unchanged. Saving still writes a draft revision and does not replace the stored extraction or approve it. The hosted preview uses migration 059, which is applied. A page outside the stored range is still refused.

Extract more pages stays on the same stored PDF. The review shows the page count, the ranges already extracted, and the next free span of at most 40 pages. Pages 341–380 follow 301–340, and pages 381–385 follow that. Choosing an overlap or the same range is refused. A busy extract stays on the form and the next attempt can finish. The new batch is its own draft. The previous source’s title, subject, curriculum and provenance are copied into that draft only when that source is already linked, through an original, to the same stored PDF. A source from another PDF is `TUTOR_INVALID` with SQLSTATE `P0001` and writes nothing. Calling the copy again returns the current draft and does not replace edits. Approval is still a separate action. Add text manually does not read the PDF. A typed page outside the open batch shows an inline message and does not request a preview. The preview permission check is unchanged.

Saving that next batch was failing with “Someone else saved this draft” after the editor’s own write. Seeding stores revision H0 for the copied details and empty sections. The first save of the extracted text commits H1. Conversion then looked up the earlier batch by the shared title and scope. That earlier draft made `admin_save_tutor_knowledge_draft` raise `TUTOR_STALE`, so the screen showed a conflict even though no second editor had saved. The typed text stayed on screen, and a retry used H1 but still collided with the same earlier draft. Migration 061 keeps the revision check. A curriculum original becomes its own source and version 1. A text or small-PDF original still uses the existing identity lookup. A genuine second editor who saves the old H0 after H1 is stored still receives `TUTOR_STALE`, and the stored section is unchanged. Approval is not retried.

A local read of `Mathematics-Curriculum.pdf` extracted pages 341–380 as 40 sections and pages 381–385 as 5 sections. Page 341’s rendered proof matches the extracted alternate-segment text, including the angle signs. Its footer prints 339. Page 380 is a three-column table. The extraction joins those columns into one stream, so that table is not reconstructed. Page 385’s probability questions and resource list match the rendered page. Its footer prints 383. None of this was written to the hosted file.

The fixture at `/dev/admin-tutor-sources?curriculum=1` only exercises the form. It does not read the Mathematics PDF. The disposable database check saved and reloaded a second range without changing the first range’s extraction or the ready file.

Deleting an eligible draft still removes that draft and its range row, and leaves the shared curriculum file ready. A source with an approved version stays `TUTOR_PROTECTED`. The same pages on one file still return the existing range. An overlap on that file is still `TUTOR_DUPLICATE`. Migration 060 did not stop a second upload of the same bytes, and it did not remove a ready file that no longer has a range. Migration 061 does not delete those existing duplicate ready files or merge rows that share a title.

The source list now shows the PDF page range beside each batch, whether the details were saved, and a stored file that has no range. A saved workspace and a file with no saved details stay separate. Matching titles are not merged. The hosted Mathematics list was not opened, so this does not identify which live rows share a file.

An identical upload reuses the oldest accessible ready file whose checksum, byte size and page count all match, but only after the pending upload is locked, its owner and reserved size match, and the extraction seal matches that pending path. A forged seal is `TUTOR_FORBIDDEN` even when the checksum already exists, and the pending row stays pending. The server hashes the stored object again before discarding the new upload. A checksum that does not match the object keeps the new file and does not delete the older row. Two uploads of the same bytes take an advisory lock; the waiter returns `TUTOR_BUSY`. Existing ranges and approvals stay.

Ordinary text and small-PDF sources still have one row for a title and scope. The 053 unique constraint is replaced by `tutor_knowledge_sources_ordinary_identity_idx`, which applies only where `curriculum_batch` is false. No `ON CONFLICT` statement targets `tutor_knowledge_sources`. The draft save still catches `unique_violation` and keeps the ordinary row. A curriculum page range is inserted with `curriculum_batch` true, so it can share a title without becoming the text source.

Delete unused PDF is a separate, permission-checked action on the shared confirmation dialog. It is allowed only when the file has no range, source or approval history. A pending upload returns `TUTOR_HELD` and stays pending. Beginning deletion marks the file `deleting`, which blocks a new range. The stored objects are removed with the Storage API. The row is deleted only when finish receives the server removal seal for that file id, checksum and path. An authenticated editor calling finish directly, or with a forged seal, leaves the row `deleting`. Audit rows remain. If removal fails, finish is not called and the same action can be retried. A range that appears after deletion has started does not move the file back to ready. Migration 061 contains no `delete from storage.objects`.

The continuation, reuse, lock and deletion checks ran on a disposable database with synthetic text, not the Mathematics PDF. The upload and deletion object checks used an in-memory map, not hosted Storage. That replay passed 83/83. Typecheck passed. The translation check passed at 4356 keys in English, French and Italian.

The other three files were read again on the same day. English Language is 2,944,948 bytes and 217 pages. General Science is 2,098,363 bytes and 118 pages. Social Studies is 2,101,106 bytes and 113 pages. Each cover still says “Curriculum for Secondary Education (SHS 1–3)” and September 2023. Page 3 of each still mixes Common Core Programme, Basic 7–10, Physical and Health Education, and September 2020 with September 2023. Pages 1–40 and 41–80 of each file extract within the section, character and time limits. Each 40-page read took under a third of a second on this machine. The layout warning is still set. Page 2 of each of those three files has no selectable text. The words “integrated science” were not in the General Science cover. None of these files was uploaded or approved.

Abort, commit and range staging set `lock_timeout` to 3 seconds. `lock_not_available` and `deadlock_detected` become `TUTOR_BUSY` with SQLSTATE `P0001`. The file row lock still makes an identical range return the existing original and an overlap raise `TUTOR_DUPLICATE`. On the disposable database, a held lock makes the same range and an overlapping range return `TUTOR_BUSY` without adding a row. After the lock is released, the same range returns the existing original and the overlap is still `TUTOR_DUPLICATE`. A commit that waits out the lock returns `TUTOR_BUSY` and leaves the row pending. Once that row is ready, abort returns `TUTOR_FORBIDDEN` and does not delete it.

The signed upload path is `{id}/upload.pdf`. The ready object is `{id}/original.pdf`. The server copies the verified bytes with `upsert: false`, so a second write does not replace the ready object. Extraction reads `original.pdf` and refuses the range when its SHA-256 does not match the stored checksum. It does not delete that object. Cleanup calls `storage.remove`. Migration 058 contains no `delete from storage.objects`. A failed removal returns `TUTOR_BUSY`. Calling the same cleanup again is safe: a ready file only loses `upload.pdf`, and a row that is already gone can lose both objects. Clicking Stage again after a busy completion retries that same file instead of reserving a second one.

No isolated Storage service is available here. Docker and the Supabase CLI are not installed, so no signed URL, no Storage HTTP upload, and no hosted bucket were exercised. The in-memory map is not that check. The database replay does show that every `storage.objects` policy in migrations 001–058 names `bucket_id`, none names `tutor-curriculum-originals`, and an authenticated insert into that bucket is rejected by row security. That is the policy text, not a running Storage API. The signed-in `/admin/tutor-sources` screen was not exercised. The range form was checked earlier on the fixture `/dev/admin-tutor-sources?curriculum=1`.

After 058 is applied, confirm the hosted bucket yourself:

1. In the Supabase Storage screen, `tutor-curriculum-originals` is private and limited to 10 MB and `application/pdf`.
2. In the SQL editor, list `storage.objects` policies. Each one should name another bucket. None should grant this bucket to `authenticated` or `anon`.
3. Upload one curriculum PDF from Admin → Tutor sources. The browser should write `{file id}/upload.pdf` only. After completion, `{file id}/original.pdf` should exist. Uploading that same signed token to `original.pdf` should fail.
4. Download `original.pdf` with the anon key. It should be refused.
5. If completion says the source is busy, click Stage again with the same file. Do not delete `storage.objects` from SQL. A leftover `upload.pdf` beside a ready `original.pdf` can be removed from the Storage screen; the ready object stays.

### Tutor answer pilot (local)

Admin URL: `/admin/tutor-answer` (requires `content.edit`). Student access stays disabled.

Environment (server only, never `NEXT_PUBLIC_`):

- `TUTOR_AI_PROVIDER` — `deepseek`, `fake`, or unset/off. Independent of `THEORY_AI_PROVIDER`.
- `TUTOR_AI_MODEL` — optional; default `deepseek-flash` (official DeepSeek API also accepts `deepseek-v4-pro`).
- `DEEPSEEK_API_KEY` — shared key with theory marking when both are enabled.
- `DEEPSEEK_BASE_URL` — optional; default `https://api.deepseek.com`.
- `TUTOR_AI_TIMEOUT_MS`, `TUTOR_AI_MAX_OUTPUT_TOKENS`, `TUTOR_AI_RUN_LIMIT` — optional bounds.
- `TUTOR_AI_INPUT_COST_PER_MTOK`, `TUTOR_AI_CACHED_INPUT_COST_PER_MTOK`, `TUTOR_AI_OUTPUT_COST_PER_MTOK` — optional cost logging.
- `TUTOR_QUERY_EXPANSION` — `on` enables the accepted search-phrase call after a lexical miss. Unset or `off` skips that call. Hostinger must set this itself; `.env.local` is not deployed.
- `TUTOR_PDF_EXTRACTION_SEAL` — required. Copy the existing local value, which is the value already used to seal hosted PDF rows. Do not create another seal.
- Leave `TUTOR_EMBEDDING_PROVIDER` unset. Do not set `EPS_ALLOW_DEV_FIXTURES` on Hostinger.
- Local fake only: `TUTOR_AI_PROVIDER=fake` and optional `TUTOR_AI_FAKE_OUTCOME`.

Teaching sample for a manual admin walkthrough, saved locally at `local-documents/tutor-answer/synthetic-plant-teaching.txt`. It is a synthetic test note, not a curriculum document. Do not treat it as the Mathematics PDF, and do not auto-approve it from this workspace. Stage it yourself as a teaching explanation if you want to try the screen.

```
--- page 2-3 ---
# Leaves

SYNTHETIC TEST FIXTURE. This is not a curriculum document and not an official teaching text.
Plants make food using light in their leaves.
```

Save it with title `Synthetic plant teaching note`, publisher `Synthetic fixture`, material type teaching explanation, country GH, curriculum wassce, level shs, language English, and the subject you select on the source form. Approve that draft yourself. Then open `/admin/tutor-answer` with that same scope and ask: `How do plants make food using light?`

A syllabus objective alone is not enough and does not trigger a paid call. Synthetic fixtures in `src/lib/tutor/answer/fixtures.ts` are for tests and the smoke script only.

Paid smoke (manual only; do not run from an agent). This reads `DEEPSEEK_API_KEY` from `.env.local` inside the process, does not print the key, does not put it on the command line, makes at most one paid request, and uses the synthetic fixture. Migration 064 is already applied; do not apply it again:

```powershell
node --experimental-strip-types scripts/tutor-answer-smoke.mjs --confirm-spend
```

Walkthrough: open `/admin/tutor-answer`, choose the saved scope, enter `How do plants make food using light?`, click Ask tutor, wait for the loading state, then read the Tutor answer card and open a source passage. The notice is “AI generated · Check against sources”. If teaching evidence is missing, the screen says so and no provider call is made. A timeout is stored as an unknown outcome and the same operation is not sent again. A timeout does not prove that DeepSeek avoided a charge. The chat completion comes back in that same HTTP response, and a timed-out call leaves no request id to retrieve. If the server still holds a confirmed result for that operation, record it with service-role `tutor_ai_reconcile_unknown_run`. That call does not contact the provider. Successful and confirmed-failed runs stay immutable. Failures keep the question and scope. Changing either one clears the previous answer. The layout polish does not need a migration.

Answer quality, fixtures only: `node --experimental-strip-types --test src/lib/tutor/answer/quality-eval.test.ts`. That run uses the fake provider. It does not read the database and it does not make a paid call. The paid command, which was not run, is `node --experimental-strip-types scripts/tutor-answer-quality-paid.mjs --confirm-spend --max-requests=4`. The screen fixture is `/dev/admin-tutor-answer` (`?state=answer|insufficient|limit|unknown|provider`, `?theme=dark`). It is not a database-backed check.

Embedding index, applied and immutable: `supabase/migrations/20261023140000_065_tutor_embedding_index.sql`. It was applied in the Supabase SQL Editor. The seven object checks passed. Do not edit it and do not apply it again. It does not change the accepted screen. DeepSeek is not the embedding provider, and the funded DeepSeek account does not pay for OpenAI embeddings. OpenAI needs its own key and billing. The scope btree narrows a query to one scope and model. Cosine still scores every matching vector. Measured on local PostgreSQL 18.4, not the hosted database: the latest run was 2 ms for 1 vector of 8 dimensions, 5 ms for 45 vectors of 8 dimensions, and 78 ms for 40 vectors of 1536 dimensions. The cosine scan of that last scope was an Index Scan and took 37 ms. Earlier runs on this machine were within a few milliseconds of those figures. A lock wait returned `TUTOR_BUSY` in 3017 ms. That is `lock_timeout`, not a computation deadline. The computation check set `statement_timeout` to 2 seconds before calling `tutor_match_section_embeddings`, disabled `lock_timeout`, and made cosine sleep for 8 seconds. The call returned `TUTOR_BUSY` in 2016 ms. Dry-run without a scope does not connect and was the command exercised here:

```powershell
node --experimental-strip-types scripts/tutor-index-embeddings.mjs
```

That prints `{"dryRun":true,"readOnly":true,"connected":false,"spent":false,"target":null,"projectRef":null,"scope":null,"planned":0}`.

Hosted dry-run for project `poykjcgbbjgbvzacyemm`. 065 is already applied. Do not apply it again. This dry-run was not run. It only reads.

Put the database URI in `.env.local` as `TUTOR_EMBEDDING_DATABASE_URL`. That file is gitignored. Copy the URI from the Supabase dashboard’s database settings and keep the password there. Do not put the URI on the command line, in chat, or in git. Use the direct host `db.poykjcgbbjgbvzacyemm.supabase.co`, or the pooler user `postgres.poykjcgbbjgbvzacyemm`. The `https://poykjcgbbjgbvzacyemm.supabase.co` API URL is rejected. If the password contains characters that are reserved in a URI, percent-encode those characters in the URI only. Do not set `TUTOR_EMBEDDING_PROVIDER`. The dry-run loads `.env.local` inside the process and does not replace a `TUTOR_EMBEDDING_DATABASE_URL` already present in the process environment. It does not print the URI and does not call a provider. Its JSON shows `target`, `projectRef`, `scope` and `planned`. A `28P01` result means PostgreSQL rejected that password. The indexer does not rewrite it. Verify or reset the database password in the Supabase dashboard, then update the same `.env.local` entry.

The `--subject` value is the approved row titled `Synthetic plant teaching note`. The test fixture id `22222222-2222-4222-8222-222222222222` is the seeded Mathematics subject and is not this row. The service-role REST path cannot read `tutor_knowledge_sources`; that table is revoked from `service_role`. This read was not run from here:

```sql
select subject.slug,
       source.subject_id,
       source.country_code,
       source.curriculum_code,
       source.level_code,
       source.language_code,
       source.resource_kind
from public.tutor_knowledge_sources source
join public.tutor_knowledge_versions version
  on version.source_id = source.id
 and version.status = 'approved'
join public.subjects subject
  on subject.id = source.subject_id
where source.document_title = 'Synthetic plant teaching note';
```

Use that row’s columns in the dry-run:

```powershell
node --experimental-strip-types scripts/tutor-index-embeddings.mjs --hosted-project=poykjcgbbjgbvzacyemm --country=GH --curriculum=wassce --subject=<subject_id from that row> --level=shs --language=en --kind=teaching_explanation
```

Confirm country, curriculum, level, language and kind against the same row before you run it. Paid indexing was not run. It adds `--confirm-spend --max-chunks=8` to that same command. `--max-chunks` must be from 1 to 40. The command calls service-role `tutor_list_approved_embedding_chunks`, skips a chunk already stored for the same revision and hash, and writes progress to `local-documents/tutor-answer/embedding-index-progress.json` only after a store.

The hosted role read you ran is enough for the ask-screen timeout. `authenticator` has `statement_timeout=8s` and `lock_timeout=8s`. `service_role` has `rolconfig=null`. PostgREST logs in as `authenticator`, so that 8-second value is the session setting. `SET ROLE` does not copy or clear role settings. Before the RPC statement, PostgREST applies only settings present on `service_role`, and there are none, so it does not write a new `statement_timeout`. The match function’s settings are `lock_timeout=3s` only. `statement_timeout` is not among them, so nothing is hoisted over the session value. This repository has no pre-request function, and the authenticator settings you read do not name one. The RPC statement therefore runs with an 8-second statement timeout. A lock wait inside the function still stops at its own 3-second lock timeout. Eight seconds is acceptable for this admin pilot. Role settings were not changed, and no wrapper was added to force 3 seconds. A same-path read of `statement_timeout` would need a new exposed function. None was added, and no slow query was run. Embeddings stay off.

### Manual publish steps, when you choose to publish

Migrations 053–065 are already applied. Do not edit them and do not apply them again. Query expansion migration `supabase/migrations/20261023160000_066_tutor_query_expansion.sql` is applied. Do not edit it and do not apply it again. Leave `TUTOR_QUERY_EXPANSION` unset until you choose to retest; the saved `.env.local` does not currently contain it. The extraction seal is already set. These files are already applied:

`supabase/migrations/20261023120000_064_tutor_answer_pilot.sql`

`supabase/migrations/20261023140000_065_tutor_embedding_index.sql`

064 adds `tutor_ai_settings`, `tutor_ai_answer_runs`, `admin_begin_tutor_ai_answer` (authenticated, `content.edit`, no caller-supplied cap), `tutor_ai_set_run_limit`, `tutor_ai_mark_dispatched`, `tutor_ai_complete_answer_run`, and `tutor_ai_reconcile_unknown_run` (service role only). The server writes the cap from `TUTOR_AI_RUN_LIMIT` before reserve, marks the run dispatched, and only then calls the provider. The same completion can be saved again. A different result is `TUTOR_AI_CONFLICT`. A timeout stays `unknown`, keeps its diagnostic, and blocks another provider call for that question. `tutor_ai_reconcile_unknown_run` can later attach a confirmed result to that same operation id without calling the provider. Successful and confirmed-failed runs cannot be changed. Do not apply 064 or 065 again. The seven hosted object checks for 065 passed. Run the dry-run command above before any `--confirm-spend` command. Embeddings stay off. Do not set `TUTOR_EMBEDDING_PROVIDER`. DeepSeek remains the only paid tutor provider. Query expansion stays off until 066 is applied and reviewed. Confirm privileges if you want to re-check the applied functions:

```sql
select p.proname,
  has_function_privilege('anon', p.oid, 'execute') as anon,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
  has_function_privilege('service_role', p.oid, 'execute') as service_role
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'admin_begin_tutor_ai_answer',
    'tutor_ai_set_run_limit',
    'tutor_ai_mark_dispatched',
    'tutor_ai_complete_answer_run',
    'tutor_ai_reconcile_unknown_run'
  )
order by p.proname;
```

Expect begin true for `authenticated` only. Expect `tutor_ai_set_run_limit`, `tutor_ai_mark_dispatched`, `tutor_ai_complete_answer_run`, and `tutor_ai_reconcile_unknown_run` true for `service_role` only. The curriculum checks below stay as they were:

```sql
select public, file_size_limit
from storage.buckets
where id = 'tutor-curriculum-originals';
```

Expect `public` false and `file_size_limit` 10000000.

```sql
select p.proname,
  has_function_privilege('anon', p.oid, 'execute') as anon,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
  has_function_privilege('service_role', p.oid, 'execute') as service_role
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'admin_reserve_tutor_curriculum_file',
    'admin_abort_tutor_curriculum_file',
    'admin_commit_tutor_curriculum_file',
    'admin_read_tutor_curriculum_file',
    'admin_read_tutor_curriculum_upload_state',
    'admin_stage_tutor_curriculum_range',
    'admin_locate_tutor_pdf',
    'admin_read_tutor_pdf_bytes',
    'admin_list_tutor_curriculum_ranges',
    'admin_read_tutor_curriculum_batch',
    'admin_seed_tutor_curriculum_workspace',
    'admin_reuse_tutor_curriculum_file',
    'admin_begin_tutor_curriculum_deletion',
    'admin_finish_tutor_curriculum_deletion'
  )
order by p.proname;
```

Expect `anon` false, `authenticated` true, `service_role` false.

```sql
select pg_get_constraintdef(oid)
from pg_constraint
where conname = 'tutor_knowledge_versions_provenance_label_check';
```

Expect a check that the trimmed publisher is between 2 and 300 characters. Restart the Next.js server so it still has `TUTOR_PDF_EXTRACTION_SEAL`. Do not apply 057 again:

`supabase/migrations/20261022100000_057_tutor_pdf_originals.sql`

These read-only checks confirm the applied migration. Run them as an admin with `content.view` where a function call is used. Do not run the migration again.

```sql
select column_name, is_nullable
from information_schema.columns
where table_schema = 'public'
  and table_name = 'tutor_knowledge_originals'
  and column_name in ('extraction_text', 'extraction_notes');
```

Expect `extraction_text` nullable and `extraction_notes` not nullable.

```sql
select p.proname, pg_get_function_identity_arguments(p.oid) as args
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('admin_stage_tutor_pdf_original', 'admin_replace_unlinked_tutor_pdf_original')
order by p.proname;
```

Expect `admin_replace_unlinked_tutor_pdf_original(uuid, text, text, text, text[], text)` and `admin_stage_tutor_pdf_original(text, text, text, text[], text)`. The older `admin_stage_tutor_original(text, text)` must still be there for text files.

```sql
select
  has_function_privilege('anon', p.oid, 'execute') as anon,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
  has_function_privilege('service_role', p.oid, 'execute') as service_role
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname = 'admin_stage_tutor_pdf_original';
```

Expect `anon` false, `authenticated` true, `service_role` false.

The extraction seal is already set in the hosted database and in the server environment. Do not insert another row and do not print the secret. A text upload does not use it. A small PDF and a curriculum range both use the existing value.

055 and 056 are already on the hosted database. The checks below confirm them. Do not apply those files again.

These read-only checks confirm `supabase/migrations/20261021160000_055_tutor_source_list_pages.sql`. Do not apply that file again. They should show one list function, the paged result, and the same execute grants as the other desk functions:

```sql
select pg_get_function_identity_arguments(p.oid) as args
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname = 'admin_list_tutor_knowledge';
```

Expect one row: `text, text, uuid, text, text, text, text, text, integer, integer`.

```sql
select
  has_function_privilege('anon', p.oid, 'execute') as anon,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
  has_function_privilege('service_role', p.oid, 'execute') as service_role
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname = 'admin_list_tutor_knowledge';
```

Expect `anon` false, `authenticated` true, `service_role` false.

```sql
select public.admin_list_tutor_knowledge('', '', null, '', '', '', '', '') ? 'total';
```

Expect `true`. Run this call as an admin with `content.view`. It uses the original eight arguments. A second ten-argument function must not be present, or this call would be ambiguous.

```sql
select count(*) from public.tutor_knowledge_originals;
```

Compare that count with the count taken before 055. It must be the same.

Incomplete drafts and deletion are already applied as `supabase/migrations/20261021180000_056_tutor_incomplete_drafts.sql`. Do not apply it again. It does not edit 053, 054 or 055. An unfinished draft is stored on the staged file with null scope fields. It is not a tutor source and is not retrieved. Replacing that file keeps the typed metadata, clears the stored sections and sets `extraction_reviewed` to false. The screen then shows the new file's extraction. Saving that extraction sets `extraction_reviewed` to true. `admin_convert_tutor_workspace` checks that reviewed revision, creates the draft, links the file and deletes the workspace in one transaction. A mismatch is `TUTOR_STALE`. An unreviewed extraction is `TUTOR_REVIEW`. There is no public discard function. Permanent deletion is limited to an unlinked staged file or a draft that has never been approved. A source with an approved or withdrawn version is refused with `TUTOR_PROTECTED`. Repeating a delete of a missing row returns `already_removed`.

After 056, a read-only check:

```sql
select column_name, is_nullable
from information_schema.columns
where table_schema = 'public'
  and table_name = 'tutor_knowledge_workspaces'
  and column_name in ('country_code', 'subject_id', 'provenance_label');
```

Expect `YES` for each. A saved incomplete draft must have those columns null, not a guessed country or the word Unknown.

```sql
select p.proname
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('admin_discard_tutor_workspace', 'admin_convert_tutor_workspace');
```

Expect only `admin_convert_tutor_workspace`. `extraction_reviewed` on `tutor_knowledge_workspaces` is false after a file replacement and true after the extracted text is saved.

### Shared interaction feedback

Navigation between pages shows a thin indeterminate bar at the top until the new route is ready. It is not a percentage and it does not finish on a timer. A button that submits a change shows a spinner and pending words such as Saving, Uploading or Deleting, and ignores a second click or keyboard submit while that request is running. Filters keep the current rows and say Updating until the latest response arrives. A known validation problem is shown beside the field. A network or server failure uses the existing error banner and keeps what was typed. Success text appears only after the server confirms the write. The objective-answer queue keeps its own small save status.

Stop for review.

