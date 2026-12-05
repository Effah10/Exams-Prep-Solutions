/**
 * Disposable student attempt gate for Q3: prompt has figure once; working/correct only in feedback texts.
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

const root = process.cwd();
const pg = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const acceptance = JSON.parse(fs.readFileSync(path.join(root, "tmp/q3-circuit-acceptance.json"), "utf8"));
const verify = JSON.parse(fs.readFileSync(path.join(root, "tmp/verify-edit-question-figures.json"), "utf8"));

function parseEnv(file) {
  return Object.fromEntries(
    fs
      .readFileSync(file, "utf8")
      .replace(/^\uFEFF/, "")
      .split(/\r?\n/)
      .filter((line) => line && !line.startsWith("#"))
      .map((line) => {
        const i = line.indexOf("=");
        return [line.slice(0, i).trim(), line.slice(i + 1).replace(/^"|"$/g, "").trim()];
      }),
  );
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const env = parseEnv(".env.local");
const API = env.NEXT_PUBLIC_SUPABASE_URL;
const service = createClient(API, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();

const q = await db.query(`select question_text, explanation from public.questions where id = $1`, [acceptance.savedQuestionId]);
const qt = String(q.rows[0].question_text || "");
const ex = String(q.rows[0].explanation || "");
const markers = [...qt.matchAll(/eps-asset:/gi)];
assert(markers.length === 1, `expected one figure marker, found ${markers.length}`);
assert(!/1\.2/.test(qt), "working leaked into attempt prompt");
assert(/1\.2/.test(ex), "working missing from feedback explanation");

const asset = qt.match(/eps-asset:([^\s)]+)/i)?.[1];
assert(asset, "asset path missing");
const signed = await service.storage.from("question-imports").createSignedUrl(asset, 120);
assert(!signed.error && signed.data?.signedUrl, `sign failed: ${signed.error?.message}`);
const img = await fetch(signed.data.signedUrl);
assert(img.ok, `image fetch ${img.status}`);
const bytes = Buffer.from(await img.arrayBuffer());
assert(bytes[0] === 0x89 && bytes.byteLength > 500, "circuit png invalid");

const options = await db.query(
  `select option_label, is_correct, option_text from public.question_options where question_id = $1 order by display_order`,
  [acceptance.savedQuestionId],
);
const correct = options.rows.find((row) => row.is_correct);
assert(correct?.option_label === "B", "correct option should remain B");

const paperQ = await db.query(
  `select 1 from public.exam_paper_questions where paper_id = $1 and question_id = $2`,
  [acceptance.paperId, acceptance.savedQuestionId],
);
assert(paperQ.rows[0], "question not on disposable paper");

const result = {
  ok: true,
  figureOnceInPrompt: markers.length === 1,
  reusedAsset: asset,
  signedOk: true,
  pngBytes: bytes.byteLength,
  attemptHidesWorking: !/1\.2/.test(qt),
  feedbackHasWorking: /1\.2/.test(ex),
  correctOption: correct.option_label,
  paperId: acceptance.paperId,
  disposableStudentId: verify.disposableStudentId,
};
fs.writeFileSync(path.join(root, "tmp/verify-q3-attempt-gate.json"), JSON.stringify(result, null, 2));
await db.end();
console.log(JSON.stringify(result, null, 2));
