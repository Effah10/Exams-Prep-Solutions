# EPS import-release handoff (local only)

Generated: 2026-11-24. No push, hosted SQL apply, or deployment performed.

## Final commit

See git log after this handoff commit. Working tree should be clean of release files once committed.

## Government theory Q1–Q10 (batch `8f0ab66c…`, paper `68eba5c4…`)

Finding vs `tmp/Government 1993.docx` fresh extract:
- Each import working solution had **one extra lead-in block** not present in the document (editorial wrapper).
- Bank Q1/Q6 had the **same substantive blocks** as the document but with a mid-answer section heading moved to the front.
- Q2–Q5, Q7–Q10 bank solutions already matched the document.

Correction applied locally (0 student attempts on this paper):
- Removed fabricated import lead-ins; aligned working suggestions to the DOCX extract.
- Reordered bank Q1/Q6 `working_content` to document order (extracted_content left immutable).
- All 10 remain `review_state=saved` and now **full fingerprint match** (prompt/parts/solutions/rubric/assets).
- Validation was not weakened.

## Automated verification

| Check | Result |
|---|---|
| `npm test` | **816 pass**, 3 skipped, **0 fail** (819 total) |
| `npm run i18n:check` | OK (5543 keys × 3 locales) |
| `npx tsc --noEmit` | OK |
| `npm run build` | OK (Next 16.4.5) |
| Reuse negatives (parts/answer/marks/figure via assert + link + save) | OK (`theory-bank-reuse-rpc.test.ts`) |
| Unsupported warning identity / replacement-related unit tests | OK |
| Module-resolution failures | Fixed (relative imports in `batch-rules.ts` + local `pg` require path) |

## Local acceptance

API: `http://127.0.0.1:55430`  
DB: `postgresql://postgres:postgres@127.0.0.1:55431/postgres`  
Result: `tmp/release-acceptance-import-result.json` — **PASS**

Covered: disposable paper create/archive/restore/safe-delete; reuse negative; renamed duplicate hash index; Government 10/10 aligned; mixed extract objective+theory; bank row preserved check; published objective paper present for student follow-on.

Remaining / partial:
- Full browser student submit journey not re-run in this pass; a published objective paper id is recorded for manual smoke.
- Figure “replace twice / reload / student render” relies on migrations 110–111 helpers present locally (`admin_attach_import_unsupported_replacement`, `import_validate_unsupported_replacement_asset`) plus unit coverage; a dedicated end-to-end browser replacement loop was not repeated here.

## Next.js security

- Installed: **16.4.3 → 16.4.5** (also `eslint-config-next@16.4.5`).
- Official advisory: [November 2026 Security Release](https://nextjs.org/blog/november-2026-security-release); fixed line **16.4.5** (15.x → 15.5.29).
- Affected range for 16.x: `>=16.0.0 <16.4.5` (multiple GHSA/CVE including GHSA-pc58-hwjq-p385 / CVE-2026-119348).
- Smallest supported patch on this line: **16.4.5**.
- Harness isolation: production middleware now 404s all `/dev/*` and `/api/dev/*` (not only import-save-harness). `harness-db` remains dynamically imported with `webpackIgnore` and production fail-closed.

## Hosted migration reconciliation (read-only)

Project: `poykjcgbbjgbvzacyemm` (linked). **No hosted writes.**

`schema_migrations` still ends at **`20261013145922`** (45 rows). Later SQL Editor applies remain unrecorded.

Evidence of applied-but-unrecorded (or partially applied) objects:
- Present: `import_group_id`, `import_batch_sections`, `item_kind`, reparse helpers, `admin_bulk_confirm_import_answers`, `import_option_labels_unique`, `admin_patch_import_item_working`, `admin_restage_mixed_import_batch`, `theory_import_bank_prompt`.
- Missing on hosted: `admin_link_theory_import_item`, `theory_import_assert_bank_reuse_match`, save-theory `link_existing` / full assert markers, archive-import helpers, unsupported-paragraph resolution helpers (probe).

### Exact gap for this release (import improvements)

Do **not** replay 096–103 / 109 blindly. Hosted already has several of those objects.

For **110 → 113** specifically (this release):
1. Prerequisites on hosted before 110: confirm `theory_import_bank_prompt` and current `admin_save_theory_import_item` baseline (109 content partially present). If 109’s empty-root / blocking pieces are incomplete, apply **109 first** after verifying missing pieces only.
2. Then apply in order (SQL Editor or controlled apply — owner-operated):
   - `20261115240000_110_unsupported_paragraph_resolution.sql`
   - `20261115250000_111_unsupported_replacement_asset_guards.sql`
   - `20261116120000_112_theory_link_existing_and_import_archive.sql`
   - `20261124120000_113_theory_bank_reuse_full_validation.sql`
3. After apply, **optionally** record versions `20261115230000`…`20261124120000` into `schema_migrations` only with explicit owner approval (repair). Do not `db push` the whole pending history.
4. App deploy only after 112+113 functions exist (`admin_link_theory_import_item`, `theory_import_assert_bank_reuse_match`).

Bare-postgres “from zero through 109” verification failed (no `auth` schema). Local Supabase already has 109→113 recorded and RPC tests pass against that chain.

## Raw SQL files (execution order)

Copies also under `tmp/release-sql/`:

1. `supabase/migrations/20261115240000_110_unsupported_paragraph_resolution.sql`
2. `supabase/migrations/20261115250000_111_unsupported_replacement_asset_guards.sql`
3. `supabase/migrations/20261116120000_112_theory_link_existing_and_import_archive.sql`
4. `supabase/migrations/20261124120000_113_theory_bank_reuse_full_validation.sql`

If 109 is incomplete on hosted, prepend:
`supabase/migrations/20261115230000_109_blocking_explanation_mismatch_and_empty_theory_root.sql`

## Backup / recovery

- Before hosted SQL: take a Supabase dashboard backup / PITR checkpoint; export critical tables if PITR window is short (`import_batches`, `import_batch_items`, `questions`, `theory_*`, `exam_papers`, `exam_paper_questions`).
- Keep the four SQL files and this handoff with the release commit SHA.
- Rollback app: redeploy previous app commit.
- Rollback SQL: restore from backup/PITR (forward migrations are not safely reversible by re-run).

## Production env (no secrets)

- `NEXT_PUBLIC_SUPABASE_URL` / anon key / service role as today.
- Ensure `NODE_ENV=production` so `/dev/*` and `/api/dev/*` 404.
- Do **not** set `EPS_IMPORT_HARNESS_URL` or `EPS_ALLOW_DEV_FIXTURES` on hosted.
- No local test account passwords in hosted env.

## Deploy order

1. Backup hosted DB.
2. Owner applies missing SQL (109 if needed → 110 → 111 → 112 → 113).
3. Verify hosted functions with the read-only probe in `tmp/hosted-reconcile-through-113.sql`.
4. Deploy app build from the release commit (Next 16.4.5).
5. Smoke: admin import upload → review → save/reuse; student open published paper → answer → submit → results; confirm answers hidden before feedback rules allow.
6. If smoke fails: revert app deploy; restore DB from backup if SQL caused issues.

## Blockers before hosted deploy

1. Hosted still missing 112/113 (and possibly 110/111 / complete 109) — owner must apply SQL.
2. Hosted `schema_migrations` drift — repair only with explicit approval.
3. Full interactive student figure/replacement browser loop not re-executed in this handoff (helpers + unit coverage present locally).
