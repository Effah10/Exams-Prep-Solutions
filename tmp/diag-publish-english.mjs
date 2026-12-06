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

const paperId = "7ff279f4-f99a-4cb3-bc97-8329ee916d00";
const { data: members } = await sb
  .from("exam_paper_questions")
  .select("question_id, display_order, source_number, questions(id, question_type, status)")
  .eq("paper_id", paperId);

const byType = {};
const byStatus = {};
for (const m of members ?? []) {
  const q = m.questions;
  if (!q) continue;
  byType[q.question_type] = (byType[q.question_type] || 0) + 1;
  byStatus[q.status] = (byStatus[q.status] || 0) + 1;
}

// Spot-check objective correct options in bulk via SQL-ish client filter
const objectiveIds = (members ?? []).filter((m) => m.questions?.question_type === "objective").map((m) => m.question_id);
let badObjective = 0;
for (let i = 0; i < objectiveIds.length; i += 40) {
  const chunk = objectiveIds.slice(i, i + 40);
  const { data: opts } = await sb.from("question_options").select("question_id, is_correct").in("question_id", chunk);
  const map = new Map();
  for (const o of opts ?? []) {
    const cur = map.get(o.question_id) || { n: 0, c: 0 };
    cur.n += 1;
    if (o.is_correct) cur.c += 1;
    map.set(o.question_id, cur);
  }
  for (const id of chunk) {
    const cur = map.get(id) || { n: 0, c: 0 };
    if (cur.n < 2 || cur.c !== 1) badObjective += 1;
  }
}

console.log(JSON.stringify({ total: members?.length, byType, byStatus, badObjective }, null, 2));
