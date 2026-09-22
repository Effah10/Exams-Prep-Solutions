# Shared Ghana-based learning content (WAEC countries)

## Product decision

Exam Prep Solutions uses **one shared learning bank** based on Ghana’s WAEC
syllabus and past-question style materials. Students from all five supported
candidate countries may use it:

- Ghana (`GH`)
- Nigeria (`NG`)
- Sierra Leone (`SL`)
- Liberia (`LR`)
- The Gambia (`GM`)

Separate country-specific question banks are **not** planned.

## What this means in the product

| Concern | Behaviour |
| --- | --- |
| Subject catalogue | Same Ghana WASSCE catalogue for every supported candidate country |
| Published learning subjects / topics / questions | Shared bank; discovery is not filtered by `profiles.country_code` |
| `profiles.country_code` | Remains the student’s own country (identity / registration). Never rewritten to Ghana for content reasons |
| Catalogue vs practice | A catalogue row is discoverable before practice content exists. It is not a promise of published questions |
| Entitlements | Shared catalogue access does **not** bypass subscriptions or other entitlement checks |
| RLS / answer protection | Unchanged. Students still cannot read raw question rows; aggregates use hardened RPCs |

## What this does **not** claim

- WAEC endorsement or affiliation
- Exact syllabus equivalence across member countries
- Identical exam formats in every country

Copy should say materials are **based on Ghana’s WASSCE syllabus**, and that
coverage and formats **may differ by country**.

## Implementation notes

- App loaders: `buildSharedStudentCatalogue` in `src/lib/student/subjects-catalogue.ts`
- Used by dashboard preview, `/student/subjects`, and subject detail
- Do **not** introduce a subject↔country eligibility table for this shared bank
- Future practice, mock exams and admin publishing should assume one shared bank
  unless product explicitly reopens country-specific banks

## Related docs

- `docs/student-content-summaries-hardening.md` — count RPCs remain active-student
  gated; country is not a content ACL for this bank
