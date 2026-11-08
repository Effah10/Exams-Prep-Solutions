# Tutor bulk import and theory marking

Teaching notes staged through Tutor sources are a separate canonical source/revision with page provenance. They are not automatic marking schemes.

## Existing theory marking integration points

- `src/lib/ai/theory-assessment/auto-config.ts` — auto marking does not read tutor knowledge.
- `src/lib/ai/theory-assessment/auto-marking.test.ts` — regression coverage for that boundary.
- `supabase/migrations/20261025120000_068_theory_auto_marking.sql` — notes that theory auto-marking does not charge tutor allowance.

## What grading still needs

Theory grading still needs the question, marks available, and the applicable marking rubric or answer key for that item. A teaching explanation may help a later explanation feature, but approving teaching notes does not connect them to theory scoring.
