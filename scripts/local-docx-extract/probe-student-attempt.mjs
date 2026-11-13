import { createClient } from "@supabase/supabase-js";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const meta = JSON.parse(fs.readFileSync(path.join(root, "tmp/redesign-screenshots/wassce-2025-batch.json"), "utf8"));
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const api = "http://127.0.0.1:55430";
const anonKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";

const anon = createClient(api, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
const login = await anon.auth.signInWithPassword({
  email: "sec-student-a@synthetic.test",
  password: "Sec-Student-A-2026!",
});
const student = createClient(api, anonKey, {
  global: { headers: { Authorization: `Bearer ${login.data.session.access_token}` } },
  auth: { persistSession: false, autoRefreshToken: false },
});

const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const subjectId = (await db.query(`select subject_id::text as id from public.exam_papers where id = $1`, [meta.paperId]))
  .rows[0].id;
const paperStatus = (await db.query(`select status from public.exam_papers where id = $1`, [meta.paperId])).rows[0];

const { data: leak } = await student.from("import_batch_items").select("id").eq("batch_id", meta.batchId).limit(1);
const { data: draftLeak } = await student
  .from("questions")
  .select("id, status, explanation")
  .eq("status", "draft")
  .limit(3);

const start = await student.rpc("student_start_past_paper", {
  p_paper_id: meta.paperId,
  p_client_request_id: randomUUID(),
});

const mock = await student.rpc("student_start_mock", {
  p_subject_id: subjectId,
  p_question_count: 5,
  p_difficulty: "mixed",
  p_feedback_mode: "end",
  p_untimed: true,
  p_duration_minutes: null,
  p_client_request_id: randomUUID(),
  p_question_type: "objective",
  p_timing_mode: "untimed",
});

const out = {
  paperStatus,
  leakRows: leak?.length ?? 0,
  draftRows: draftLeak?.length ?? 0,
  pastPaper: {
    error: start.error?.message ?? null,
    keys: start.data && typeof start.data === "object" ? Object.keys(start.data) : null,
    questionCount: start.data?.questions?.length ?? null,
    attemptId: start.data?.attemptId ?? start.data?.id ?? null,
  },
  mock: {
    error: mock.error?.message ?? null,
    keys: mock.data && typeof mock.data === "object" ? Object.keys(mock.data) : null,
    ok: mock.data?.ok ?? null,
    questionCount: mock.data?.session?.questions?.length ?? mock.data?.questions?.length ?? null,
    attemptId: mock.data?.session?.attemptId ?? mock.data?.attemptId ?? mock.data?.id ?? null,
  },
};
fs.writeFileSync(path.join(root, "tmp/redesign-screenshots/student-attempt.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
await db.end();
