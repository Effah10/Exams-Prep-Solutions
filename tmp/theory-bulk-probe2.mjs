import pg from "pg";
import { createRequire } from "module";
const require = createRequire(import.meta.url);

// Use project TS via dynamic compile is heavy; reimplement minimal status from known rules
// and pull bank provenance.

const BATCH = "8f0ab66c-f17a-4819-97b9-f107f1271283";
const PAPER = "68eba5c4-44ce-4488-b0f4-3d481d4f44bb";
const THEORY_SECTION = "4b170501-9c32-4f32-94ae-dffc520020c5";

const c = new pg.Client({
  connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres",
});

function normalize(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/\*\*|__|\*|_/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function preview(text, n = 140) {
  return String(text ?? "").replace(/\s+/g, " ").trim().slice(0, n);
}

await c.connect();

const items = await c.query(
  `select id, source_number, section_id, review_state, saved_question_id, linked_question_id,
          duplicate_decision, item_kind, working, extracted, duplicate_matches, warnings, resolved_warnings, updated_at
   from import_batch_items
   where batch_id = $1 and section_id = $2 and source_number between 1 and 10
   order by source_number`,
  [BATCH, THEORY_SECTION],
);

const members = await c.query(
  `select epq.source_number, epq.question_id, epq.display_order, q.question_text, q.status::text,
          q.created_at, q.source, q.year
   from exam_paper_questions epq
   join questions q on q.id = epq.question_id
   where epq.paper_id = $1 and epq.source_number between 1 and 10
   order by epq.source_number`,
  [PAPER],
);

const memberByNum = new Map(members.rows.map((m) => [m.source_number, m]));

console.log("THEORY_Q1_Q10");
for (const item of items.rows) {
  const m = memberByNum.get(item.source_number);
  const approvals = item.working?.approvals ?? {};
  const suggestionNodes = [];
  const walk = (node, key) => {
    if (node?.suggestion) suggestionNodes.push(key || "root");
    for (const p of node?.parts ?? []) walk(p, p.stableKey);
  };
  walk(item.working, "");
  const pendingApprox = suggestionNodes.filter((k) => {
    const entry = approvals[k === "" || k === "root" ? "root" : k];
    return !entry?.revision;
  });

  const bankMatches = (item.duplicate_matches ?? []).filter((d) => d.targetType === "bank_question");
  const batchMatches = (item.duplicate_matches ?? []).filter((d) => d.targetType === "import_item");

  console.log(
    JSON.stringify({
      Q: item.source_number,
      id: item.id,
      section_id: item.section_id,
      review_state: item.review_state,
      saved_question_id: item.saved_question_id,
      linked_question_id: item.linked_question_id,
      duplicate_decision: item.duplicate_decision,
      theory_can_save: item.review_state === "approved" && !(item.warnings ?? []).some((w) => w.severity === "error" || w.code === "prompt_answer_scope_mismatch"),
      suggestion_keys: suggestionNodes,
      approvals_keys: Object.keys(approvals),
      pending_suggestion_approx: pendingApprox,
      ui_approx:
        item.review_state === "excluded"
          ? "skipped"
          : pendingApprox.length
            ? "needs_review"
            : item.review_state === "saved"
              ? "saved"
              : "ready",
      bank_dup_count: bankMatches.length,
      batch_dup_count: batchMatches.length,
      bank_dups: bankMatches,
      item_preview: preview(item.working?.prompt),
      paper_qid: m?.question_id ?? null,
      paper_preview: preview(m?.question_text),
      content_match: m ? normalize(item.working?.prompt) === normalize(m.question_text) : false,
      paper_q_source: m?.source ?? null,
      paper_q_created_at: m?.created_at ?? null,
      paper_q_status: m?.status ?? null,
    }),
  );
}

// Which other imports saved these paper questions?
const qids = members.rows.map((m) => m.question_id);
const provenance = await c.query(
  `select i.saved_question_id, i.batch_id, i.id as item_id, i.source_number, i.item_kind, i.review_state,
          b.source_filename, b.status as batch_status
   from import_batch_items i
   join import_batches b on b.id = i.batch_id
   where i.saved_question_id = any($1::uuid[])
   order by i.source_number, i.batch_id`,
  [qids],
);
console.log("PROVENANCE");
console.log(JSON.stringify(provenance.rows, null, 2));

// Are there exact bank matches that detection missed?
console.log("BANK_SCAN_SAME_SUBJECT");
const subject = (await c.query(`select subject_id from exam_papers where id=$1`, [PAPER])).rows[0].subject_id;
for (const item of items.rows) {
  const norm = normalize(item.working?.prompt);
  const hits = await c.query(
    `select id, left(question_text,120) as preview, status::text
     from questions
     where subject_id = $1 and question_type = 'theory'
       and regexp_replace(lower(question_text), '[^[:alnum:][:space:]]', ' ', 'g') is not null
     order by created_at desc
     limit 200`,
    [subject],
  );
  const matched = hits.rows.filter((h) => normalize(h.preview) === norm || normalize(h.preview).startsWith(norm.slice(0, 40)));
  // better: exact normalize full text
  const full = await c.query(
    `select id, status::text, left(question_text,160) as preview
     from questions
     where subject_id = $1 and question_type = 'theory' and id = $2`,
    [subject, memberByNum.get(item.source_number)?.question_id],
  );
  console.log(
    JSON.stringify({
      Q: item.source_number,
      item_id: item.id,
      paper_qid: memberByNum.get(item.source_number)?.question_id,
      paper_row: full.rows[0] ?? null,
      exact_norm_to_paper: normalize(item.working?.prompt) === normalize(full.rows[0]?.preview),
    }),
  );
}

// Simulate unique violation path: would insert new q then link source_number collide
console.log("COLLISION_SIM");
for (const item of items.rows) {
  const m = memberByNum.get(item.source_number);
  console.log(
    JSON.stringify({
      Q: item.source_number,
      would_create_new_question: item.saved_question_id == null,
      occupied_by: m?.question_id,
      same_content: m ? normalize(item.working?.prompt) === normalize(m.question_text) : false,
      decision: m && normalize(item.working?.prompt) === normalize(m.question_text) ? "SHOULD_link_existing" : "TRUE_collision_or_empty",
    }),
  );
}

// Check live admin_save_exam_paper_question unique handling
const linkFn = await c.query(
  `select pg_get_functiondef(oid) as def from pg_proc where proname='admin_save_exam_paper_question' order by oid desc limit 1`,
);
const def = linkFn.rows[0]?.def ?? "";
console.log("SAVE_PAPER_Q_UNIQUE", /unique|source_number|23505/i.test(def));
console.log(def.match(/unique[\s\S]{0,200}|source_number[\s\S]{0,120}|23505[\s\S]{0,80}/gi)?.slice(0, 12));

await c.end();
