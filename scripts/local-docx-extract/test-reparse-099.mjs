/**
 * Regression: reparse insert tracking, no false missing flags, stable null-sourceNumber rematch,
 * and fingerprint invalidation when a linked bank question changes.
 */
import { createClient } from "@supabase/supabase-js";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";

const pg = createRequire(new URL("../local-016-ticket-reads-verify/package.json", import.meta.url))("pg");
const api = "http://127.0.0.1:55430";
const anonKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const databaseUrl = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const anon = createClient(api, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
const login = await anon.auth.signInWithPassword({
  email: "sec-admin@synthetic.test",
  password: "Sec-Admin-Test-2026!",
});
if (login.error) throw login.error;
const admin = createClient(api, anonKey, {
  global: { headers: { Authorization: `Bearer ${login.data.session.access_token}` } },
  auth: { persistSession: false, autoRefreshToken: false },
});
const adminId = login.data.user.id;
const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
await db.query("begin");
await db.query(`select set_config('eps.import_item_internal', '1', true)`);

const subject = (await db.query(`select id from public.subjects where name ilike 'Integrated Science' limit 1`)).rows[0];
const batchId = randomUUID();
const paperId = randomUUID();

await db.query(
  `insert into public.exam_papers
     (id, subject_id, year, paper_type, status, created_by, title, exam_body, examination, paper_number)
   values ($1,$2,2099,'objective','draft',$3,'reparse-099-fixture','WASSCE','WASSCE',1)`,
  [paperId, subject.id, adminId],
);

const sha = "a".repeat(64);
await db.query(
  `insert into public.import_batches (id, created_by, status, source_filename, source_bytes, source_sha256, storage_path, exam_paper_id, document_role)
   values ($1,$2,'in_review','reparse-099.docx',12,$3,$4,$5,'combined')`,
  [batchId, adminId, sha, `${batchId}/x.docx`, paperId],
);

function q(seq, sourceNumber, text) {
  return {
    sequence: seq,
    sourceNumber,
    questionText: text,
    options: [
      { label: "A", text: "one" },
      { label: "B", text: "two" },
      { label: "C", text: "three" },
      { label: "D", text: "four" },
    ],
    answer: { status: "candidate", label: "B", optionIndex: 1, basis: "explicit", evidence: "test" },
    explanation: "because two",
    warnings: [],
    reviewStatus: "needs_confirmation",
  };
}

const base = [q(1, 1, "First question"), q(2, 2, "Second question")];
for (const item of base) {
  await db.query(
    `insert into public.import_batch_items
      (batch_id, sequence, source_number, extracted, working, answer_candidate, warnings, review_state, item_kind)
     values ($1,$2,$3,$4::jsonb, public.import_working_from_extracted($4::jsonb), $5::jsonb, '[]'::jsonb, 'pending', 'objective')`,
    [batchId, item.sequence, item.sourceNumber, JSON.stringify(item), JSON.stringify(item.answer)],
  );
}
await db.query("commit");

const withNew = [...base, q(3, null, "New unnumbered question")];
const { data: preview1, error: p1e } = await admin.rpc("admin_preview_import_reparse", {
  p_batch_id: batchId,
  p_questions: withNew,
});
assert(!p1e, `preview1 failed: ${p1e?.message}`);
assert(preview1.newQuestions === 1, `expected newQuestions=1 got ${preview1.newQuestions}`);
assert(preview1.missingFromSource === 0, `expected missingFromSource=0 got ${preview1.missingFromSource}`);
assert(preview1.canApply && preview1.fingerprint, "preview1 not applicable");

const { data: apply1, error: a1e } = await admin.rpc("admin_apply_import_reparse", {
  p_batch_id: batchId,
  p_questions: withNew,
  p_preview_fingerprint: preview1.fingerprint,
});
assert(!a1e, `apply1 failed: ${a1e?.message}`);
assert(apply1.inserted === 1, `expected inserted=1 got ${apply1.inserted}`);
assert(apply1.missingFlagged === 0, `new insert must not be flagged missing; got ${apply1.missingFlagged}`);

const afterInsert = await db.query(
  `select id, sequence, source_number,
          exists (select 1 from jsonb_array_elements(warnings) w where w->>'code'='missing_from_source') as missing_flag
   from public.import_batch_items where batch_id=$1 order by sequence`,
  [batchId],
);
assert(afterInsert.rows.length === 3, `expected 3 items got ${afterInsert.rows.length}`);
assert(afterInsert.rows.every((r) => !r.missing_flag), "no item should carry missing_from_source after insert");
const inserted = afterInsert.rows.find((r) => r.sequence === 3);
assert(inserted && inserted.source_number == null, "inserted null-sourceNumber item should keep sequence 3");

// Repeat reparse with same payload: no duplicate insert.
const { data: preview2 } = await admin.rpc("admin_preview_import_reparse", {
  p_batch_id: batchId,
  p_questions: withNew,
});
assert(preview2.newQuestions === 0, `repeat preview newQuestions should be 0 got ${preview2.newQuestions}`);
const { data: apply2, error: a2e } = await admin.rpc("admin_apply_import_reparse", {
  p_batch_id: batchId,
  p_questions: withNew,
  p_preview_fingerprint: preview2.fingerprint,
});
assert(!a2e, `apply2 failed: ${a2e?.message}`);
assert((apply2.inserted ?? 0) === 0, `repeat must not insert duplicates; got ${apply2.inserted}`);
const count2 = (
  await db.query(`select count(*)::int as n from public.import_batch_items where batch_id=$1`, [batchId])
).rows[0].n;
assert(count2 === 3, `still 3 items after repeat, got ${count2}`);

// Remove Q2 from source → genuine missing flag, no deletion.
const withoutTwo = [withNew[0], withNew[2]];
const { data: preview3 } = await admin.rpc("admin_preview_import_reparse", {
  p_batch_id: batchId,
  p_questions: withoutTwo,
});
assert(preview3.missingFromSource === 1, `expected missingFromSource=1 got ${preview3.missingFromSource}`);
const { data: apply3, error: a3e } = await admin.rpc("admin_apply_import_reparse", {
  p_batch_id: batchId,
  p_questions: withoutTwo,
  p_preview_fingerprint: preview3.fingerprint,
});
assert(!a3e, `apply3 failed: ${a3e?.message}`);
assert(apply3.missingFlagged === 1, `expected missingFlagged=1 got ${apply3.missingFlagged}`);
const q2 = (
  await db.query(
    `select review_state,
            exists (select 1 from jsonb_array_elements(warnings) w where w->>'code'='missing_from_source') as missing_flag
     from public.import_batch_items where batch_id=$1 and source_number=2`,
    [batchId],
  )
).rows[0];
assert(q2, "removed source question must still exist");
assert(q2.missing_flag, "removed source question must be flagged missing_from_source");
assert(q2.review_state === "pending", "missing item should return to pending");

// Linked bank fingerprint: save-like link then change bank → stale apply.
await db.query("begin");
await db.query(`select set_config('eps.import_item_internal', '1', true)`);
const qid = randomUUID();
await db.query(
  `insert into public.questions (id, subject_id, question_type, question_text, status, explanation, version)
   values ($1,$2,'objective','linked draft','draft','old',1)`,
  [qid, subject.id],
);
await db.query(
  `update public.import_batch_items set saved_question_id=$2, review_state='saved', updated_at=now()
   where batch_id=$1 and source_number=1`,
  [batchId, qid],
);
await db.query("commit");

const { data: preview4 } = await admin.rpc("admin_preview_import_reparse", {
  p_batch_id: batchId,
  p_questions: withoutTwo,
});
await db.query(`update public.questions set explanation='changed after preview', version=version+1, updated_at=now() where id=$1`, [
  qid,
]);
const { error: staleErr } = await admin.rpc("admin_apply_import_reparse", {
  p_batch_id: batchId,
  p_questions: withoutTwo,
  p_preview_fingerprint: preview4.fingerprint,
});
assert(staleErr && /IMPORT_REPARSE_STALE/.test(staleErr.message), `expected stale after bank change, got ${staleErr?.message}`);

// Cleanup fixture batch
await db.query("begin");
await db.query(`select set_config('eps.import_item_internal', '1', true)`);
await db.query(`delete from public.import_batches where id=$1`, [batchId]);
await db.query(`delete from public.questions where id=$1`, [qid]);
await db.query(`delete from public.exam_papers where id=$1`, [paperId]);
await db.query("commit");
await db.end();

console.log(
  JSON.stringify(
    {
      ok: true,
      cases: [
        "insert_once_not_missing",
        "repeat_no_duplicate",
        "removed_flagged_not_deleted",
        "null_sourceNumber_sequence_stable",
        "linked_bank_change_stale",
      ],
    },
    null,
    2,
  ),
);
