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

console.log("URL", env.NEXT_PUBLIC_SUPABASE_URL);
const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const ids = ["5cddd1fd-dc9e-4140-9672-11371b0c44e3", "7ff279f4-f99a-4cb3-bc97-8329ee916d00"];

for (const id of ids) {
  const paper = await sb
    .from("exam_papers")
    .select("id,title,year,paper_type,status,ai_theory_marking,subjects(name)")
    .eq("id", id)
    .maybeSingle();
  const pub = await sb.rpc("exam_paper_publication_check", { p_paper_id: id });
  const ready = await sb.rpc("exam_paper_readiness", { p_paper_id: id });
  const problems = pub.data?.problems ?? [];
  const reasonCounts = {};
  const byType = { objective: 0, theory: 0, other: 0 };

  // Enrich with question types for sample
  const qids = problems.map((p) => p.questionId).filter(Boolean);
  let typesById = new Map();
  if (qids.length) {
    const { data: qs } = await sb.from("questions").select("id,question_type,status").in("id", qids);
    typesById = new Map((qs ?? []).map((q) => [q.id, q]));
  }

  for (const p of problems) {
    const q = typesById.get(p.questionId);
    const qt = q?.question_type ?? "other";
    byType[qt] = (byType[qt] || 0) + 1;
    for (const r of p.reasons || []) reasonCounts[r] = (reasonCounts[r] || 0) + 1;
  }

  console.log(
    JSON.stringify(
      {
        id,
        paper: paper.data,
        paperErr: paper.error?.message,
        publishable: pub.data?.publishable,
        memberCount: pub.data?.memberCount,
        missingDetails: pub.data?.missingDetails,
        paperIssues: pub.data?.paperIssues,
        aiTheoryMarking: pub.data?.aiTheoryMarking,
        problemCount: problems.length,
        problemsByQuestionType: byType,
        reasonCounts,
        sampleProblems: problems.slice(0, 8).map((p) => ({
          order: p.displayOrder,
          src: p.sourceNumber,
          type: typesById.get(p.questionId)?.question_type,
          status: typesById.get(p.questionId)?.status,
          reasons: p.reasons,
        })),
        readiness: ready.data
          ? {
              ready: ready.data.ready,
              issues: ready.data.issues,
              ineligibleCount: ready.data.ineligibleCount,
              attention: (ready.data.attentionQuestionIds || []).length,
            }
          : ready.error?.message,
        pubErr: pub.error?.message,
      },
      null,
      2,
    ),
  );
}
