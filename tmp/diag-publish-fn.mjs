import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";

const env = Object.fromEntries(
  fs
    .readFileSync(".env.local", "utf8")
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i), l.slice(i + 1).replace(/^["']|["']$/g, "")];
    }),
);

const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const paperId = "5cddd1fd-dc9e-4140-9672-11371b0c44e3";

const { data: members } = await sb
  .from("exam_paper_questions")
  .select("question_id, display_order, source_number, questions(id, question_type, status, model_answer)")
  .eq("paper_id", paperId)
  .order("display_order");

const summary = { total: members?.length ?? 0, byType: {}, byStatus: {}, objectiveIssues: [], theoryIssues: [] };
for (const m of members ?? []) {
  const q = m.questions;
  if (!q) continue;
  summary.byType[q.question_type] = (summary.byType[q.question_type] || 0) + 1;
  summary.byStatus[q.status] = (summary.byStatus[q.status] || 0) + 1;
  if (q.question_type === "objective") {
    const { count: optCount } = await sb
      .from("question_options")
      .select("*", { count: "exact", head: true })
      .eq("question_id", q.id);
    const { count: correctCount } = await sb
      .from("question_options")
      .select("*", { count: "exact", head: true })
      .eq("question_id", q.id)
      .eq("is_correct", true);
    const reasons = [];
    if ((optCount ?? 0) < 2) reasons.push("option_count");
    if ((correctCount ?? 0) !== 1) reasons.push("correct_option");
    if (reasons.length) {
      summary.objectiveIssues.push({ order: m.display_order, src: m.source_number, reasons, opts: optCount, correct: correctCount });
    }
  } else if (q.question_type === "theory") {
    const { count: points } = await sb
      .from("theory_marking_points")
      .select("*", { count: "exact", head: true })
      .eq("question_id", q.id);
    const reasons = [];
    if (!String(q.model_answer || "").trim()) reasons.push("missing_model_answer");
    if ((points ?? 0) === 0) reasons.push("missing_marking_points");
    if (reasons.length) {
      summary.theoryIssues.push({ order: m.display_order, src: m.source_number, reasons, points });
    }
  }
}

// Check whether ambiguous helper exists / flags any theory Q
const { data: theoryIds } = await sb
  .from("exam_paper_questions")
  .select("question_id, questions!inner(question_type)")
  .eq("paper_id", paperId)
  .eq("questions.question_type", "theory");

const ambiguous = [];
for (const row of theoryIds ?? []) {
  const { data, error } = await sb.rpc("theory_question_has_ambiguous_answer_shaped_parts", {
    p_question_id: row.question_id,
  });
  if (error) {
    ambiguous.push({ id: row.question_id, error: error.message });
    break;
  }
  if (data === true) ambiguous.push({ id: row.question_id, ambiguous: true });
}

console.log(JSON.stringify({ summary, ambiguousSample: ambiguous.slice(0, 10), ambiguousCount: ambiguous.filter((a) => a.ambiguous).length }, null, 2));
