import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
for (const line of readFileSync(join(root, ".env.local"), "utf8").split(/\r?\n/)) {
  const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
  if (!match) continue;
  let value = match[2].trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
  if (process.env[match[1]] == null || process.env[match[1]] === "") process.env[match[1]] = value;
}

const { assessExternalEvidence, selectEvidenceBodies, selectQuestionRelevantExcerpt, filterAuthorityHits } = await import(
  pathToFileURL(join(root, "src/lib/tutor/external/evidence.ts")).href
);
const { parseExamScopeFromQuestion } = await import(pathToFileURL(join(root, "src/lib/tutor/external/period.ts")).href);
const { TUTOR_EXTERNAL_MIN_CONTENT_CHARS } = await import(pathToFileURL(join(root, "src/lib/tutor/external/types.ts")).href);

const question =
  "For Ghana WASSCE private candidates in 2026, what are the official rules about taking mobile phones into the examination hall?";
const scope = parseExamScopeFromQuestion({
  question,
  countryCode: "GH",
  curriculumCode: "wassce",
  subjectId: "11111111-1111-4111-8111-111111111111",
});
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const { data } = await admin
  .from("tutor_external_search_cache")
  .select("hits")
  .eq("domain_policy_version", "gh-waec-v2")
  .order("created_at", { ascending: false })
  .limit(1)
  .maybeSingle();
const hits = Array.isArray(data?.hits) ? data.hits : [];
const authority = filterAuthorityHits(hits, "GH");
const withBody = authority.filter((h) => (h.content || "").trim().length >= TUTOR_EXTERNAL_MIN_CONTENT_CHARS);
const evidenceHits = selectEvidenceBodies(withBody);
const evidenceText = evidenceHits.map((h) => h.content.trim()).join("\n\n");
const draft = selectQuestionRelevantExcerpt(evidenceText, question, 1200);
const assessment = assessExternalEvidence({ question, answer: draft, scope, hits: authority });
console.log(
  JSON.stringify(
    {
      evidenceHitUrls: evidenceHits.map((h) => h.url),
      evidenceLen: evidenceText.length,
      draftLen: draft.length,
      draftHead: draft.slice(0, 160),
      draftHasWarning: /SPECIAL WARNING ON MOBILE PHONES/i.test(draft),
      level: assessment.level,
      unsupported: assessment.unsupportedAnswerTokens,
      citationExcerpt: assessment.citations[0]?.excerpt?.slice(0, 200) ?? null,
    },
    null,
    2,
  ),
);
