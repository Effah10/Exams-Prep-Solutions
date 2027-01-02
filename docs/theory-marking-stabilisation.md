# Theory marking and import stabilisation

Branch `feature/universal-ai-theory-marking`, migrations 183 to 186. This follows PR #16 and comes before MFA.

## Why marking failed

English Language 2016 May/June Theory was published without recorded marks. Nothing in the original documents printed them either: 0 of 154 imported theory questions contain printed marks. The old rules treated a question without marks as "allocation mismatch" and sent it to manual review **before** calling the AI. The AI service was never contacted, so the student saw "0 of 3 answers marked, 3 need review".

The same rule blocked any paper with missing marks, a missing approved guide, or the per-paper AI switch turned off.

## How it works now

1. A student submits. The marks for every question are frozen with the attempt, so later edits never change a past result.
2. Marks come from the approved scheme, then from confirmed marks, then from a practice allocation. Practice allocations are labelled as estimates and never shown as official WAEC marks.
3. Blank answers get zero with no AI call. Every other answer is marked by AI, using the approved guide, a model answer, or AI-written criteria, in that order.
4. Simple sums in a student's working are checked by the application itself, because the AI can miss a slip such as 26 - 20 = 5. The AI is told which sums are wrong.
5. The database checks that the marks fit the question. A valid result is released automatically, and the student's page updates by itself.
6. A provider failure is retried up to four times. After that the submission appears under **Failed**, where an administrator can retry it.

## Checklist

Done means implemented and checked locally. Nothing here has run against production.

| # | Requirement | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Find the actual failure | Done | Cause above, reproduced with the real paper in an isolated database |
| 2 | AI marking by default, manual history kept | Done | DB tests 181 and 183; teacher drafts are never overwritten |
| 3 | Missing marks: recognise, estimate, validate, bulk approve | Done | `printed-marks.test.ts`, allocation scenarios, **Theory marking > Marks** |
| 4 | Student progress, automatic result, feedback per part | Done | Real exam in the browser with the real AI service |
| 5 | Simple admin marking page, withhold, audit | Done | DB scenarios and browser |
| 6 | Recover past submissions | Done, not run on production | **Mark with AI**, per submission or in bulk |
| 7 | Retries, duplicates, concurrency, timeouts, cost, prompt injection | Done | 16 DB scenarios; two prompt-injection cases with the real AI service |
| 8 | Interface faults from the six screenshots | Done | Browser at 390 and 1440 px |
| 9 | Tests, build, migration replay | Done | Results below |
| 10 | AI for every paper, switch removed | Done | The old database setting has no effect (DB test 183) |
| 11 | Paper settings and preview for any subject | Done | `exam-sections.test.ts`, DB test 185 |
| 12 | Heading and instruction recovery from the stored document | Done | Preview tested. Staff-edited questions are skipped and listed |
| 13 | Integrated Science 2024 recovery | Done in isolation | 23 blockers to 0; all 50 questions kept; paper published |
| 14 | Repeated imports | Done | `reconcile.test.ts`, DB tests 184 |
| 15 | Blockers and Needs attention agree | Done | Both read the same database check |
| 16 | Delete and replace dialogs | Done | Browser on a phone; replacement waits for open attempts |
| 17 | Extra acceptance cases | Done | DB tests 183 to 185 and browser |
| 18 | Delivery | Waiting for the owner | Release procedure supplied separately |

## Final experience changes (migration 186)

- **Theory results:** the long disclaimer is replaced by one line of guidance. A small note appears only when estimated marks were used. **How this was marked** explains the AI marking.
- **Progress:** the New results section is gone. Attempt history has an Unread filter, New badges and **Mark all as read**. Opening Progress does not mark anything as read; opening a result does. Objective and theory percentages are shown separately.
- **Buttons:** primary, secondary and destructive styles are consistent across the student pages.
- **Weekly Practice League:** a voluntary XP table, installed switched off. Simulated competitors are always labelled and step aside as students join. It has its own tables and never touches marks, progress or examination rankings. Points are worked out in the database when the league is opened, so there is no scheduled job.

## Results

- Unit and database tests: 1,143 run, 1,138 passed, 5 skipped, 0 failed.
- The 49 database tests pass on a fresh database and on an upgraded copy of production's schema and content with placeholder accounts.
- Real AI service: two browser exams on English 2016 scored 80.5/100 and 82.5/150 in about 21 to 23 seconds with 3 calls each, released automatically. In the second, a selected but blank essay scored zero without a call. Ten Mathematics, Integrated Science and Social Studies cases, including method marks, a wrong reference answer and prompt injection, fell in the expected ranges.
- A full exam marked by AI gives an opted-in student one ranking entry.
- All 20 new or changed administrator functions refuse a student. No function is open to signed-out visitors.
- Accessibility scan (WCAG A and AA): no violations on the student dashboard, Progress, league, examination rankings, exams and theory result pages in light and dark mode, or on the administrator league page.
- Types, translations (en, fr, it) and production build pass. Lint has no errors.

## Known limits

- League points are not recalculated if a mark is corrected later.
- A student's league points update when someone in that league opens it, not in the background.
- Where a paper has no printed marks, the marks are practice estimates until staff approve or correct them.
- A choice inside one question, such as "answer either (b) or (c)", is not enforced. Choices between questions and sections are.
- `THEORY_AUTO_DAILY_CAP` limits AI calls per day. Answers above it wait and are marked the next day.
- AI marks can differ from a teacher's, and the same answer can get slightly different marks each time: one maths answer scored 7 to 9 out of 10 over seven runs. Results are described as practice results, not official grades.
- Recovery never overwrites a question staff have edited.
- A paper that shares an import with another paper can be archived or replaced, but not deleted.
