# Internal launch checklist

Engineering status for features already described on public marketing pages. This file is not shown to visitors.

Current product stage: Student portal (catalogue, objective practice RPCs, profile/settings). Authentication and the public marketing site are in place. Theory practice, mocks, subscriptions/payments UI and AI are not built yet.

**Progress:** See `docs/project-progress.md` — migrations 009–012 manually applied; isolated practice SQL verified; live practice verification deferred until client content + authorised entitlement; migration history reconciliation outstanding.

## Advertised on public pages — still needs implementation or verification

| Feature | Public description | Implementation |
| --- | --- | --- |
| Published subject catalogue | `/subjects` lists active subjects from the database | **Verify** against approved seed (English Language, Mathematics, Integrated Science, Social Studies). Elective classification exists (`subjects.is_core`) but Phase One seed is core-only. |
| Student registration and trial | Create an account, begin with a trial | **Verify** registration, email confirmation and trial-days configuration. Custom SMTP is still outstanding. |
| Practice by subject and topic | Objective and theory questions, explanations, theory comparison with model answers and marking points | **Not built.** Admin CMS can store approved questions. There is no student practice engine, public subject detail page, or topic browser. |
| Timed CBT mock exams | Sit, submit, server-side objective scoring, review screen, weaker topics | **Not built.** Stage 5. |
| Progress tracking | Subject and topic performance after attempts | **Not built.** Stage 8. |
| AI Tutor and AI Mock Examiner | Metered, server-side explanations and mock feedback; plan daily limits | **Foundation only, local, not applied.** Migration 053 stores versioned sources and retrieves approved passages by lexical word overlap. No student chat, voice, model call, scoring or adaptive learning. The AI Mock Examiner is not built. Keep the public disclaimer: AI guidance may contain mistakes. |
| Access plans and entitlements | Paid plans control subjects, mocks, retakes and AI limits | **Not built.** Stage 6. Pricing page correctly withholds unpublished commercial prices. |
| Paystack / Mobile Money | Activate a subscription | **Not built.** Stage 7. Do not advertise as available. |
| Student dashboard learning tools | Practice, mocks and progress on `/student/dashboard` | **Not built.** Dashboard is account-only with an honest empty state. |
| Contact / support tickets | Public contact form; signed-in tickets later | Form is a layout placeholder and does not submit. Keep that honesty. |

## Must not change for launch copy

- Real access checks, RLS and feature guards stay in force.
- Unfinished controls must not report success.
- Do not invent working destinations (no fake practice, mock, or subject-detail routes).
- Do not seed pretend subjects or questions to fill a design.
- Exam questions, options, solutions and marking points stay in the database language; do not auto-translate them.

## Approved Phase One subjects (seed)

| Canonical name | Slug | Classification |
| --- | --- | --- |
| English Language | `english-language` | Core (`is_core = true`) |
| Mathematics | `mathematics` | Core |
| Integrated Science | `integrated-science` | Core |
| Social Studies | `social-studies` | Core |

Public pages read `subjects` where `is_active = true` (RLS). Draft or inactive subjects must never appear. Questions are admin-only.
