# Import Centre (migration 023) — local runbook

**Status:** local implementation only. Do not apply migration `20260930180000_023_question_import.sql` to the live Supabase project until explicitly authorised.

## What this adds

- Private staging tables `import_batches` and `import_batch_items`.
- Private Storage bucket `question-imports` (service-role access only from server actions).
- Idempotent RPC `admin_save_import_batch_item` (draft question + paper link, safe to retry).
- Admin routes:
  - `/admin/questions/import` — upload + batch list
  - `/admin/questions/import/[batchId]` — review workspace
- Entry points: Question bank header **Import questions**; exam paper **Import questions** (inherits paper id).

## Apply locally (isolated Postgres)

```powershell
node scripts/local-023-verify/run.mjs
```

This replays migrations through **023** on embedded Postgres (port **55456**, database `eps_023`). It does not touch the live project.

### Precheck SQL (live project — read only)

Run in the Supabase SQL editor **before** applying 023. Expect **no rows** (migration not applied yet):

```sql
select to_regclass('public.import_batches') as import_batches,
       to_regclass('public.import_batch_items') as import_batch_items;

select proname
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and proname in (
    'admin_save_import_batch_item',
    'admin_update_import_batch_item',
    'admin_bulk_confirm_import_answers'
  );
```

### Postcheck SQL (after local replay or authorised live apply)

```sql
-- Tables and owner-scoped resume index
select indexname, indexdef
from pg_indexes
where tablename = 'import_batches'
  and indexname = 'import_batches_resume_sha_idx';

-- Item updates are RPC-only for authenticated (no UPDATE grant)
select privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name = 'import_batch_items'
  and grantee = 'authenticated'
order by privilege_type;

select proname
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and proname like 'admin_%import%'
order by 1;
```

Expected: resume index on `(created_by, source_sha256)`; authenticated grants on `import_batch_items` are **SELECT** only; trusted RPCs include `admin_insert_import_batch_items`, guarded `admin_reset_import_batch_items`, `admin_update_import_batch_item`, `admin_resolve_import_item_warning`, `admin_refresh_import_batch_duplicates`, and hardened `admin_save_import_batch_item` (no direct item INSERT/UPDATE for editors).

## Re-extraction and duplicate safety

- `admin_reset_import_batch_items` locks the batch and refuses re-extraction with
  `IMPORT_REEXTRACT_SAVED_ITEMS` once any item is `saved` or has a
  `saved_question_id`. The saved question link and review history remain intact.
- A permitted reset deletes only an entirely unsaved staging set and writes an
  `import_reset_items` audit entry with the deleted item count.
- Duplicate matches are typed:
  - `targetType = bank_question` carries a real `questionId` and can offer
    **Link existing** when the match is exact.
  - `targetType = import_item` carries an `itemId` and `kind = batch_exact`.
    It warns about another pending import item but cannot be linked as a Question
    Bank record; the reviewer must explicitly choose **Create as new** or handle
    the peer first.

## Bulk answer confirmation

Bulk confirmation is intentionally strict. The current working question text,
option labels/text, and candidate answer must still match the extraction after
case and whitespace normalisation only. Punctuation is retained, so wording
changes such as adding **not**, changing `+` to `−`, or editing an option require
individual confirmation.

## Manual UI checks (after `npx next dev`)

**No live writes:** use the dev fixture and browser script first.

```powershell
npx next dev
# separate terminal:
cd scripts/local-023-browser && npm install && node run.mjs
```

The script opens `/dev/admin-import` and checks upload, review/correction
submission, and refresh/resume behavior.

Production-path checks (against a **local** Supabase stack only, not the owner’s live project unless authorised):

1. Open `/admin/questions/import` — upload rules mention DOCX-only; unsupported formats explained.
2. From an exam paper (Social Studies 2022 draft), use **Import questions** — upload should pre-link the paper.
3. Review workspace: filters, edit text/options, confirm answer, bulk confirm, save approved as drafts; **two consecutive edits** on one item without reload.
4. Re-upload the same file — should **resume** your own open batch (SHA-256 match, owner-scoped).
5. Another admin uploading the same document gets a **separate** batch (same hash allowed per owner).
6. Viewer persona (`/dev/...`) cannot edit; editor without publish can import/save drafts but not publish (existing controls).

## WASSCE 2022 sample (manual, file stays outside repo)

```powershell
node --experimental-strip-types scripts/local-docx-extract/run.ts "C:\path\to\WASSCE 2022.docx"
```

Expect **50 questions**, **200 options**, Question **28** Roman statements preserved, Questions **40–41** flagged (apply Arbitration / Allegiance corrections in review — not in the parser).

Link the import to the existing Social Studies 2022 draft paper (do **not** auto-create another paper). Preserve **expected count 50**, **60 minutes**, and instructions on that paper.

## Source file retention (outstanding)

Automatic deletion after completion or 30 days is **not** implemented. The migration documents retention as a pending policy decision.

## Publish after import

Import saves **drafts** only. Publish questions and the paper through existing Question Bank and Exam Papers controls (`content.publish` required).
