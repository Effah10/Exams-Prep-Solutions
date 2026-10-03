import crypto from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, "..", "local-016-ticket-reads-verify", "package.json"));
const pg = require("pg");
const URL = "postgres://postgres:postgres@127.0.0.1:55457/eps_026";
const editor = "23000000-0000-4000-8000-000000000002";
const subject = "44444444-4444-4444-8444-444444444444";
const run = crypto.randomBytes(3).toString("hex");
const results = [];
const check = (name, ok, detail) => results.push({ name, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) });

const admin = new pg.Client({ connectionString: URL });
await admin.connect();

async function asEditor(client, sql, params) {
  await client.query("begin");
  try {
    await client.query("select set_config('request.jwt.claim.sub', $1, true)", [editor]);
    await client.query("select set_config('request.jwt.claim.role', 'authenticated', true)");
    await client.query("set local role authenticated");
    const out = await client.query(sql, params);
    await client.query("commit");
    return { ok: true, rows: out.rows };
  } catch (error) {
    await client.query("rollback");
    return { ok: false, message: error.message, code: error.code };
  }
}

async function paper(label) {
  const year = 1990 + Math.floor(Math.random() * 30);
  const row = await admin.query(
    `insert into public.exam_papers (subject_id, title, year, paper_type, duration_minutes, status, created_by, updated_by)
     values ($1, $2, $3, 'objective', 60, 'draft', $4, $4) returning id::text`,
    [subject, `029 ${label} ${run}`, year, editor],
  );
  return row.rows[0].id;
}

function working(text) {
  return {
    questionText: text,
    options: ["A", "B", "C", "D"].map((label) => ({ label, text: `${text} option ${label}` })),
    correctOptionLabel: "B",
    explanation: `Explanation for ${text}`,
  };
}

/** A batch whose items are already approved and confirmed, as the review RPCs leave them. */
async function batch(paperId, label, items) {
  const b = await admin.query(
    `insert into public.import_batches (created_by, status, source_filename, source_bytes, source_sha256, exam_paper_id)
     values ($1, 'in_review', $2, 100, $3, $4) returning id::text`,
    [editor, `029-${label}-${run}.docx`, crypto.randomBytes(32).toString("hex"), paperId],
  );
  const ids = {};
  await admin.query("begin");
  await admin.query("select set_config('eps.import_item_internal', '1', true)");
  let sequence = 0;
  for (const item of items) {
    sequence += 1;
    const w = working(`029 ${label} ${run} Q${item.source ?? `x${sequence}`}`);
    const row = await admin.query(
      `insert into public.import_batch_items (batch_id, sequence, source_number, extracted, working, answer_confirmed, review_state, duplicate_decision, linked_question_id)
       values ($1, $2, $3, $4::jsonb, $4::jsonb, true, 'approved', $5, $6) returning id::text`,
      [b.rows[0].id, sequence, item.source, JSON.stringify(w), item.link ? "link_existing" : null, item.link ?? null],
    );
    ids[item.key ?? item.source] = row.rows[0].id;
  }
  await admin.query("commit");
  return { id: b.rows[0].id, ids };
}

const save = (client, itemId) => asEditor(client, `select public.admin_save_import_batch_item($1::uuid)::text as id`, [itemId]);

async function members(paperId) {
  const rows = await admin.query(
    `select question_id::text as q, source_number as s, display_order as o from public.exam_paper_questions where paper_id = $1 order by display_order`,
    [paperId],
  );
  return rows.rows;
}

function layoutChecks(prefix, rows, expectedCount) {
  const orders = rows.map((row) => row.o);
  check(`${prefix}: ${expectedCount} links`, rows.length === expectedCount, rows.length);
  check(`${prefix}: positions are 1..${rows.length} and unique`, orders.every((o, i) => o === i + 1), orders.join(","));
  check(`${prefix}: no question linked twice`, new Set(rows.map((row) => row.q)).size === rows.length);
}

// 0. The replaced function keeps 025's lock timeout.
const config = await admin.query(
  `select proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'admin_save_import_batch_item'`,
);
check("function keeps lock_timeout=5s and empty search_path", JSON.stringify(config.rows[0].proconfig) === JSON.stringify(["search_path=\"\"", "lock_timeout=5s"]), config.rows[0].proconfig);

const client = new pg.Client({ connectionString: URL });
await client.connect();

// 1. Saving out of order lands in original order.
{
  const p = await paper("out-of-order");
  const sources = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const b = await batch(p, "ooo", sources.map((source) => ({ source })));
  for (const source of [5, 2, 9, 1, 10, 3, 7, 4, 8, 6]) {
    const out = await save(client, b.ids[source]);
    if (!out.ok) check(`out of order: save Q${source}`, false, out.message);
  }
  const rows = await members(p);
  layoutChecks("out of order", rows, 10);
  check("out of order: paper follows original numbers", rows.map((row) => row.s).join(",") === sources.join(","), rows.map((row) => row.s).join(","));
}

// 2. A failed save changes nothing; the retry takes its proper place without a duplicate.
{
  const p = await paper("retry");
  const b = await batch(p, "retry", [1, 2, 3, 4, 5, 6].map((source) => ({ source })));
  const foreign = await admin.query(
    `select id::text from public.questions where subject_id = $1 and question_type = 'objective' and question_text not like '029 %' order by created_at limit 1`,
    [subject],
  );
  await admin.query(`insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, added_by) values ($1, $2, 4, 1, $3)`, [p, foreign.rows[0].id, editor]);
  for (const source of [1, 2, 3]) await save(client, b.ids[source]);
  const before = await members(p);
  const failed = await save(client, b.ids[4]);
  const after = await members(p);
  check("retry: number already used fails as a paper-link conflict", !failed.ok && failed.message === "IMPORT_PAPER_LINK_CONFLICT", failed.message);
  check("retry: failed save leaves every position unchanged", JSON.stringify(before) === JSON.stringify(after));
  const item4 = await admin.query(`select review_state, saved_question_id from public.import_batch_items where id = $1`, [b.ids[4]]);
  check("retry: failed item is not marked saved", item4.rows[0].review_state === "approved" && !item4.rows[0].saved_question_id);
  await asEditor(client, `select public.admin_remove_exam_paper_question($1::uuid, $2::uuid)`, [p, foreign.rows[0].id]);
  await save(client, b.ids[5]);
  const retried = await save(client, b.ids[4]);
  const again = await save(client, b.ids[4]);
  await save(client, b.ids[6]);
  const rows = await members(p);
  check("retry: second attempt succeeds", retried.ok, retried.message);
  check("retry: saving again returns the same question", again.ok && again.rows[0].id === retried.rows[0].id);
  layoutChecks("retry", rows, 6);
  check("retry: paper follows original numbers", rows.map((row) => row.s).join(",") === "1,2,3,4,5,6", rows.map((row) => row.s).join(","));
  const made = await admin.query(`select count(*)::int as n from public.questions where question_text like $1`, [`029 retry ${run} %`]);
  check("retry: exactly six bank questions, none left by the failure", made.rows[0].n === 6, made.rows[0].n);
}

// 3. Two imports saving to one paper at the same time.
{
  const p = await paper("concurrent");
  const odd = Array.from({ length: 10 }, (_, i) => i * 2 + 1);
  const even = Array.from({ length: 10 }, (_, i) => i * 2 + 2);
  const a = await batch(p, "conc-a", [...odd.map((source) => ({ source })), { source: 21, key: "clash" }]);
  const b = await batch(p, "conc-b", [...even.map((source) => ({ source })), { source: 21, key: "clash" }]);
  const ca = new pg.Client({ connectionString: URL });
  const cb = new pg.Client({ connectionString: URL });
  await Promise.all([ca.connect(), cb.connect()]);
  const shuffle = (list) => list.map((v) => [Math.random(), v]).sort((x, y) => x[0] - y[0]).map((x) => x[1]);
  const [ra, rb] = await Promise.all([
    (async () => { const out = []; for (const key of shuffle([...odd, "clash"])) out.push({ key, ...(await save(ca, a.ids[key])) }); return out; })(),
    (async () => { const out = []; for (const key of shuffle([...even, "clash"])) out.push({ key, ...(await save(cb, b.ids[key])) }); return out; })(),
  ]);
  const all = [...ra, ...rb];
  const failures = all.filter((r) => !r.ok);
  check("concurrent: only the shared number 21 fails, once", failures.length === 1 && failures[0].key === "clash" && failures[0].message === "IMPORT_PAPER_LINK_CONFLICT", failures.map((f) => `${f.key}:${f.message}`));
  check("concurrent: no lock timeouts", !all.some((r) => r.code === "55P03"));
  const rows = await members(p);
  layoutChecks("concurrent", rows, 21);
  check("concurrent: paper follows original numbers 1..21", rows.map((row) => row.s).join(",") === Array.from({ length: 21 }, (_, i) => i + 1).join(","), rows.map((row) => row.s).join(","));

  // Linking a question that is already on the paper adds nothing and moves nothing.
  const firstQuestion = rows[0].q;
  const linkBatch = await batch(p, "conc-link", [{ source: 40, link: firstQuestion }]);
  const linked = await save(client, linkBatch.ids[40]);
  const afterLink = await members(p);
  check("concurrent: linking an attached question succeeds", linked.ok && linked.rows[0].id === firstQuestion, linked.message);
  check("concurrent: linking an attached question changes no positions", JSON.stringify(afterLink) === JSON.stringify(rows));
  await Promise.all([ca.end(), cb.end()]);
}

// 4. A manually arranged paper keeps its arrangement.
{
  const p = await paper("manual");
  const made = [];
  for (const label of ["m5", "m1", "m3", "mx"]) {
    const out = await asEditor(client, `select public.admin_save_question($1::jsonb)::text as id`, [
      JSON.stringify({
        subject_id: subject,
        question_type: "objective",
        question_text: `029 manual ${run} ${label}`,
        status: "draft",
        explanation: "Manual",
        options: ["A", "B"].map((l, i) => ({ option_label: l, option_text: `${label} ${l}`, is_correct: i === 0, display_order: i + 1 })),
      }),
    ]);
    if (!out.ok) check(`manual: create ${label}`, false, out.message);
    made.push(out.rows[0].id);
  }
  // Arranged by hand: number 5 first, then 1, then 3, then a question without a number.
  const arrangement = [[made[0], 5], [made[1], 1], [made[2], 3], [made[3], null]];
  for (const [index, [q, s]] of arrangement.entries()) {
    await admin.query(`insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, added_by) values ($1, $2, $3, $4, $5)`, [p, q, s, index + 1, editor]);
  }
  const before = await members(p);
  const b = await batch(p, "manual", [{ source: 2 }, { source: 5, key: "attached", link: made[0] }]);
  const attached = await save(client, b.ids.attached);
  const afterAttached = await members(p);
  check("manual: saving a question already on the paper changes nothing", attached.ok && JSON.stringify(afterAttached) === JSON.stringify(before), attached.message);
  const added = await save(client, b.ids[2]);
  const rows = await members(p);
  const existingOrder = rows.filter((row) => made.includes(row.q)).map((row) => row.q);
  check("manual: new question saved", added.ok, added.message);
  check("manual: hand-arranged questions keep their relative order", JSON.stringify(existingOrder) === JSON.stringify(made));
  check("manual: new number 2 goes after number 1", rows.map((row) => row.s ?? "none").join(",") === "5,1,2,3,none", rows.map((row) => row.s ?? "none").join(","));
  layoutChecks("manual", rows, 5);
}

await client.end();
await admin.end();
const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.ok || r.detail === undefined ? "" : `  -> ${JSON.stringify(r.detail)}`}`);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
