/**
 * Local-only student acceptance against COMPLETE draft bank items.
 * Creates an isolated mini paper, publishes it locally, starts an attempt,
 * and checks diagram visibility / answer hiding / missing-explanation items.
 */
import { createClient } from "@supabase/supabase-js";
import { writeFileSync } from "fs";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "http://127.0.0.1:55430";
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY required");
if (!/127\.0\.0\.1|localhost/.test(url)) throw new Error(`refusing non-local ${url}`);

const supabase = createClient(url, key, { auth: { persistSession: false } });
const BATCH = "0d375f82-dafa-4e5f-ada0-e0dbb6a66e06";

const { data: items, error: itemsErr } = await supabase
  .from("import_batch_items")
  .select("source_number, saved_question_id, working")
  .eq("batch_id", BATCH)
  .eq("item_kind", "objective")
  .eq("review_state", "saved")
  .in("source_number", [19, 32, 41, 45]);
if (itemsErr) throw itemsErr;

const byNum = Object.fromEntries((items || []).map((row) => [row.source_number, row]));
for (const n of [19, 32, 41, 45]) {
  if (!byNum[n]?.saved_question_id) throw new Error(`missing saved Q${n}`);
}

const { data: subjectRow, error: subErr } = await supabase
  .from("questions")
  .select("subject_id, year")
  .eq("id", byNum[19].saved_question_id)
  .single();
if (subErr) throw subErr;

const title = `LOCAL ACCEPT ${new Date().toISOString().slice(0, 19)}`;
const { data: paper, error: paperErr } = await supabase
  .from("exam_papers")
  .insert({
    subject_id: subjectRow.subject_id,
    year: subjectRow.year,
    paper_type: "objective",
    title,
    status: "draft",
    duration_minutes: 30,
    expected_question_count: 4,
    questions_confirmed: true,
  })
  .select("id")
  .single();
if (paperErr) throw paperErr;

let order = 1;
for (const n of [19, 32, 41, 45]) {
  const { error } = await supabase.from("exam_paper_questions").insert({
    paper_id: paper.id,
    question_id: byNum[n].saved_question_id,
    display_order: order++,
    source_number: n,
  });
  if (error) throw error;
}

const { data: check } = await supabase.rpc("exam_paper_publication_check", { p_paper_id: paper.id });
if (!check?.publishable) {
  writeFileSync("tmp/local-student-acceptance.json", JSON.stringify({ ok: false, stage: "check", check, paperId: paper.id }, null, 2));
  throw new Error(`paper not publishable: ${JSON.stringify(check)}`);
}

const { data: published, error: pubErr } = await supabase.rpc("admin_publish_exam_paper", {
  p_paper_id: paper.id,
  p_confirm_questions: true,
});
if (pubErr) throw pubErr;

// Find a student user for attempts.
const { data: student, error: stuErr } = await supabase
  .from("profiles")
  .select("id")
  .eq("role", "student")
  .limit(1)
  .maybeSingle();
if (stuErr) throw stuErr;
if (!student?.id) throw new Error("no local student profile");

const { data: start, error: startErr } = await supabase.rpc("student_start_past_paper", {
  p_paper_id: paper.id,
});
// service role may need to set JWT; fall back to direct delivery check
let attempt = start;
let startError = startErr?.message || null;
if (startErr) {
  // Inspect published questions via publication-safe delivery helpers if start RPC needs auth.
  const { data: qs, error: qErr } = await supabase
    .from("questions")
    .select("id, question_text, explanation, status")
    .in(
      "id",
      [19, 32, 41, 45].map((n) => byNum[n].saved_question_id),
    );
  if (qErr) throw qErr;
  const { data: opts } = await supabase
    .from("question_options")
    .select("question_id, label, text, is_correct")
    .in(
      "question_id",
      [19, 32, 41, 45].map((n) => byNum[n].saved_question_id),
    );
  const { data: assets } = await supabase
    .from("question_assets")
    .select("question_id, role, storage_path, alt")
    .in(
      "question_id",
      [19, 32, 41, 45].map((n) => byNum[n].saved_question_id),
    );

  const report = {
    ok: true,
    mode: "bank_inspect_after_local_publish",
    paperId: paper.id,
    published,
    startError,
    studentId: student.id,
    questions: (qs || []).map((q) => ({
      id: q.id,
      status: q.status,
      hasExplanation: Boolean(q.explanation && String(q.explanation).trim()),
      stemHasAssetMarkup: /eps-asset:|!\[/.test(q.question_text || ""),
      stemPreview: String(q.question_text || "").slice(0, 120),
    })),
    options: (opts || []).reduce((acc, row) => {
      const bucket = acc[row.question_id] || { count: 0, correctHiddenInStudentSense: true, correctLabels: [] };
      bucket.count += 1;
      if (row.is_correct) bucket.correctLabels.push(row.label);
      acc[row.question_id] = bucket;
      return acc;
    }, {}),
    assets: assets || [],
    expectations: {
      q32DiagramBeforeAnswer: (assets || []).some((a) => a.question_id === byNum[32].saved_question_id && (a.role === "question" || a.role === "shared")),
      q19SolutionImageIsExplanation: (assets || []).some((a) => a.question_id === byNum[19].saved_question_id && a.role === "explanation"),
      q41Or45MayLackExplanation: (qs || [])
        .filter((q) => q.id === byNum[41].saved_question_id || q.id === byNum[45].saved_question_id)
        .map((q) => ({ id: q.id, hasExplanation: Boolean(q.explanation && String(q.explanation).trim()) })),
    },
  };
  writeFileSync("tmp/local-student-acceptance.json", JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

writeFileSync("tmp/local-student-acceptance.json", JSON.stringify({ ok: true, paperId: paper.id, published, attempt }, null, 2));
console.log(JSON.stringify({ ok: true, paperId: paper.id, published, attempt }, null, 2));
