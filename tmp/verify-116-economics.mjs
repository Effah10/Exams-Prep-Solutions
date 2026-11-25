/**
 * Migration 116 local verify: Content contributor blank Q19, reassign Q31→Q32, reload, save.
 * Leaves published Economics bank rows untouched (snapshot compared at end).
 */
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const apiUrl = "http://127.0.0.1:55430";
const databaseUrl = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const anonKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const serviceKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

const ECONOMICS_BATCH = "0d375f82-dafa-4e5f-ada0-e0dbb6a66e06";
const GRAPH_SRC =
  "0d375f82-dafa-4e5f-ada0-e0dbb6a66e06/assets/979b3700-c390-4afc-bd92-fb92c583d6c8/258_rId6_word_media_image2.png.png";

const report = { ok: false, steps: [], errors: [] };
const push = (step, data) => {
  report.steps.push({ step, ...(data ?? {}) });
  console.log(JSON.stringify({ step, ...(data ?? {}) }));
};

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();

const bankBefore = await db.query(
  `select i.source_number, q.id::text as question_id, q.status, q.question_text, q.explanation, q.updated_at
   from public.import_batch_items i
   join public.questions q on q.id = i.saved_question_id
   where i.batch_id = $1 and i.source_number in (19,31,32)
   order by i.source_number`,
  [ECONOMICS_BATCH],
);
push("bank_snapshot", {
  rows: bankBefore.rows.map((r) => ({
    n: r.source_number,
    status: r.status,
    qAsset: /eps-asset:/.test(r.question_text ?? ""),
    eAsset: /eps-asset:/.test(r.explanation ?? ""),
    explHas500: /500/.test(r.explanation ?? ""),
  })),
});

const anon = createClient(apiUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
const service = createClient(apiUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const login = await anon.auth.signInWithPassword({
  email: "contrib-probe-1ce47255@synthetic.test",
  password: "Contrib-Probe-2026!",
});
if (login.error) throw login.error;
const contribId = login.data.user.id;
const authed = createClient(apiUrl, anonKey, {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { headers: { Authorization: `Bearer ${login.data.session.access_token}` } },
});
push("signed_in_contributor", { contribId });

const batchId = randomUUID();
const item19 = randomUUID();
const item31 = randomUUID();
const item32 = randomUUID();
const sha = createHash("sha256").update(`116-econ-${batchId}`).digest("hex");

const downloaded = await service.storage.from("question-imports").download(GRAPH_SRC);
if (downloaded.error) throw downloaded.error;
const graphBytes = Buffer.from(await downloaded.data.arrayBuffer());
const graphPath = `${batchId}/assets/${item31}/258_graph.png`;
const up = await service.storage.from("question-imports").upload(graphPath, graphBytes, {
  contentType: "image/png",
  upsert: true,
});
if (up.error) throw up.error;

const subject = await db.query(`select id from public.subjects where name ilike '%econom%' order by name limit 1`);
const subjectId = subject.rows[0]?.id;
if (!subjectId) throw new Error("Economics subject missing");
const paperId = randomUUID();
await db.query(
  `insert into public.exam_papers (id, subject_id, year, paper_type, status, created_by, examination, duration_minutes, country_code, title, expected_question_count)
   values ($1,$2,2025,'objective','draft',$3,'WASSCE',50,'GH',$4,3)`,
  [paperId, subjectId, contribId, `116 Economics fixture ${batchId.slice(0, 8)}`],
);
await db.query(
  `insert into public.import_batches (
     id, created_by, status, source_filename, source_bytes, source_sha256, storage_path, source_kind, document_role, exam_paper_id
   ) values ($1,$2,'in_review',$3,$4,$5,$6,'docx','combined',$7)`,
  [batchId, contribId, "116-econ-fixture.docx", graphBytes.byteLength, sha, `${batchId}/${sha}.docx`, paperId],
);

const warning19 = {
  code: "unsupported_content",
  severity: "error",
  message: "Paragraph 160 contains unsupported content.",
  paragraphs: [160],
};
const warning31 = {
  code: "unsupported_content",
  severity: "error",
  message: "Paragraph 258 contains unsupported content.",
  paragraphs: [258],
};

const working19 = {
  questionText: "The total value of cash crops exported in a country was $ 500 m. If the value of cocoa exports is represented by a pie chart sector of 60°, calculate the value of cocoa exports.",
  explanation: "The total export value = $500 million.\n\nThe full circle = 360°.\n\nValue of cocoa exports = $83.33 million",
  options: [
    { label: "A", text: "$83.33 million", isCorrect: true },
    { label: "B", text: "$100 million", isCorrect: false },
    { label: "C", text: "$250 million", isCorrect: false },
    { label: "D", text: "$60 million", isCorrect: false },
  ],
  correctOptionLabel: "A",
  assets: [],
};
const working31 = {
  questionText: "Which of the following factor inputs matches correctly with its reward?",
  explanation: "Use the diagram below to answer question 32.\n\nEntrepreneurial ability and profit matches correctly.",
  options: [
    { label: "A", text: "Land — interest", isCorrect: false },
    { label: "B", text: "Labour — rent", isCorrect: false },
    { label: "C", text: "Capital — wage", isCorrect: false },
    { label: "D", text: "Entrepreneur — profit", isCorrect: true },
  ],
  correctOptionLabel: "D",
  assets: [
    {
      paragraph: 258,
      storagePath: graphPath,
      mime: "image/png",
      alt: "Diagram for Q32",
      role: "explanation",
      recovered: true,
    },
  ],
};
const working32 = {
  questionText: "The curve shown in the diagram is",
  explanation: "The shape represents the total product (TP) curve.",
  options: [
    { label: "A", text: "total product curve", isCorrect: true },
    { label: "B", text: "average cost curve", isCorrect: false },
    { label: "C", text: "marginal revenue curve", isCorrect: false },
    { label: "D", text: "demand curve", isCorrect: false },
  ],
  correctOptionLabel: "A",
  assets: [],
};

const now = new Date().toISOString();
await db.query("begin");
await db.query(`select set_config('eps.import_item_internal', '1', true)`);
for (const row of [
  { id: item19, n: 19, working: working19, warnings: [warning19], seq: 1 },
  { id: item31, n: 31, working: working31, warnings: [warning31], seq: 2 },
  { id: item32, n: 32, working: working32, warnings: [], seq: 3 },
]) {
  await db.query(
    `insert into public.import_batch_items (
       id, batch_id, sequence, source_number, item_kind, review_state, answer_confirmed,
       extracted, working, warnings, resolved_warnings, updated_at
     ) values (
       $1,$2,$3,$4,'objective','pending',true,
       $5::jsonb,$5::jsonb,$6::jsonb,'[]'::jsonb,$7::timestamptz
     )`,
    [row.id, batchId, row.seq, row.n, JSON.stringify(row.working), JSON.stringify(row.warnings), now],
  );
}
await db.query("commit");
push("fixture_ready", { batchId, item19, item31, item32, graphPath });

const stamp = async (id) => {
  const r = await db.query(`select updated_at from public.import_batch_items where id=$1`, [id]);
  return r.rows[0].updated_at;
};

// Q19 Reviewed: no image needed
const blank = await authed.rpc("admin_resolve_import_unsupported_blank", {
  p_item_id: item19,
  p_expected_updated_at: await stamp(item19),
  p_paragraph: 160,
});
if (blank.error) {
  report.errors.push(`blank19: ${blank.error.message}`);
  throw new Error(blank.error.message);
}
push("blank_q19", { data: blank.data });

// Move graph + instruction from Q31 → Q32 question
const reassign = await authed.rpc("admin_reassign_import_unsupported_paragraph", {
  p_source_item_id: item31,
  p_expected_updated_at: await stamp(item31),
  p_paragraph: 258,
  p_target_item_id: item32,
  p_target_field: "question",
});
if (reassign.error) {
  report.errors.push(`reassign: ${reassign.error.message}`);
  throw new Error(reassign.error.message);
}
push("reassign_q31_to_q32", { data: reassign.data });

// Reload
const reloaded = await db.query(
  `select source_number, review_state, resolved_warnings, warnings,
          working->>'questionText' as q, working->>'explanation' as e,
          working->'assets' as assets
   from public.import_batch_items where batch_id=$1 order by source_number`,
  [batchId],
);
push("reload", {
  items: reloaded.rows.map((r) => ({
    n: r.source_number,
    review_state: r.review_state,
    resolved: r.resolved_warnings,
    warningCodes: (r.warnings ?? []).map((w) => w.code),
    qHasBridge: /Use the diagram below/i.test(r.q ?? ""),
    eHasBridge: /Use the diagram below/i.test(r.e ?? ""),
    qHasAsset: /eps-asset:/.test(r.q ?? ""),
    eHasAsset: /eps-asset:/.test(r.e ?? ""),
    assetParas: (r.assets ?? []).map((a) => a.paragraph),
  })),
});

const after19 = reloaded.rows.find((r) => r.source_number === 19);
const after31 = reloaded.rows.find((r) => r.source_number === 31);
const after32 = reloaded.rows.find((r) => r.source_number === 32);
if (!(after19?.resolved_warnings ?? []).includes("unsupported_content:160")) {
  throw new Error("Q19 blank did not persist after reload");
}
if (/Use the diagram below/i.test(after31?.e ?? "") || /eps-asset:/i.test(after31?.e ?? "")) {
  throw new Error("Q31 still holds bridge/graph after reassign");
}
if (!/Use the diagram below/i.test(after32?.q ?? "") || !/eps-asset:/i.test(after32?.q ?? "")) {
  throw new Error("Q32 question missing bridge/graph after reassign");
}

// Save each item (creates draft bank questions) via SQL as the contributor.
for (const id of [item19, item31, item32]) {
  await db.query("begin");
  await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [contribId]);
  await db.query(`select set_config('request.jwt.claim.role', 'authenticated', true)`);
  const saved = await db.query(
    `select public.admin_save_import_item(
       $1::uuid,
       (select updated_at from public.import_batch_items where id = $1),
       (select working from public.import_batch_items where id = $1),
       true,
       array[]::text[],
       null,
       null
     ) as result`,
    [id],
  );
  await db.query("commit");
  push("saved", { id, data: saved.rows[0]?.result });
}

const savedRows = await db.query(
  `select i.source_number, i.review_state, i.saved_question_id::text as qid, i.working,
          q.status, q.question_text, q.explanation
   from public.import_batch_items i
   left join public.questions q on q.id = i.saved_question_id
   where i.batch_id=$1 order by i.source_number`,
  [batchId],
);
push("saved_bank", {
  rows: savedRows.rows.map((r) => ({
    n: r.source_number,
    status: r.status,
    review_state: r.review_state,
    qid: r.qid,
    qAsset: /eps-asset:/.test(r.question_text ?? r.working?.questionText ?? ""),
    eAsset: /eps-asset:/.test(r.explanation ?? r.working?.explanation ?? ""),
    explHas500: /500/.test(r.explanation ?? r.working?.explanation ?? ""),
    qHasBridge: /Use the diagram below/i.test(r.question_text ?? r.working?.questionText ?? ""),
  })),
});

const q19 = savedRows.rows.find((r) => r.source_number === 19);
const q32 = savedRows.rows.find((r) => r.source_number === 32);
const q19Text = q19?.question_text ?? q19?.working?.questionText ?? "";
const q19Expl = q19?.explanation ?? q19?.working?.explanation ?? "";
const q32Text = q32?.question_text ?? q32?.working?.questionText ?? "";
if (!q19?.qid || !q32?.qid) throw new Error("Save did not create bank questions (paper link / ready gate)");
if (/eps-asset:/.test(q19Expl) || /eps-asset:/.test(q19Text)) {
  throw new Error("Q19 still has image after blank+save");
}
if (!/500/.test(q19Expl)) throw new Error("Q19 lost calculation explanation");
if (!/eps-asset:/.test(q32Text)) throw new Error("Q32 missing graph after save");

// Student-facing: Q32 stem asset signs; Q19 explanation is feedback-only (not in live stem).
const assetMatch = /eps-asset:([^\s)]+)/.exec(q32Text);
const assetPath = assetMatch?.[1] ?? null;
let signedUrl = null;
if (assetPath) {
  const signed = await service.storage.from("question-imports").createSignedUrl(assetPath, 60);
  if (signed.error) throw signed.error;
  signedUrl = signed.data.signedUrl;
}
push("student_signing", {
  q32StemAssetPath: assetPath,
  q32StemSignsDuringTest: Boolean(signedUrl),
  q19ExplanationNotInStem: !/eps-asset:/.test(q19Text) && /500/.test(q19Expl),
  q19ExplanationFeedbackOnly: Boolean(q19Expl) && !/eps-asset:/.test(q19Text),
});

const bankAfter = await db.query(
  `select i.source_number, q.id::text as question_id, q.question_text, q.explanation, q.updated_at
   from public.import_batch_items i
   join public.questions q on q.id = i.saved_question_id
   where i.batch_id = $1 and i.source_number in (19,31,32)
   order by i.source_number`,
  [ECONOMICS_BATCH],
);
const unchanged = bankBefore.rows.every((before) => {
  const after = bankAfter.rows.find((r) => r.source_number === before.source_number);
  return (
    after &&
    after.question_id === before.question_id &&
    after.question_text === before.question_text &&
    after.explanation === before.explanation &&
    String(after.updated_at) === String(before.updated_at)
  );
});
push("published_economics_unchanged", { unchanged });

report.ok = unchanged && report.errors.length === 0;
fs.writeFileSync(path.join(root, "tmp/verify-116-economics.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ ok: report.ok, errors: report.errors }, null, 2));
await db.end();
if (!report.ok) process.exitCode = 1;
