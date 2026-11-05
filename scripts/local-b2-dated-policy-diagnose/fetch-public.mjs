/**
 * Free HTTPS fetch of cached official URLs (not Tavily). Diagnosis only.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const ssrfUrl = pathToFileURL(join(root, "src/lib/tutor/external/ssrf.ts")).href;
const periodUrl = pathToFileURL(join(root, "src/lib/tutor/external/period.ts")).href;
const evidenceUrl = pathToFileURL(join(root, "src/lib/tutor/external/evidence.ts")).href;
const policyUrl = pathToFileURL(join(root, "src/lib/tutor/external/policy.ts")).href;

const { fetchTrustedPage, authorityHosts } = await import(ssrfUrl);
const { pageSupportsExaminationPeriod, parseExamScopeFromQuestion } = await import(periodUrl);
const { assessExternalEvidence, filterAuthorityHits } = await import(evidenceUrl);
const { examAuthorityHostsForCountry } = await import(policyUrl);

const urls = [
  "https://waecgh.org/category/wassce",
  "https://waecgh.org/home/wassce-school",
  "https://waecgh.org",
  "https://waecgh.org/withheld/withheld-records-wassce-sc-2022",
];

const hosts = authorityHosts("GH");
const results = [];
for (const url of urls) {
  const fetched = await fetchTrustedPage({
    url,
    allowedHosts: hosts,
    timeoutMs: 8000,
    maxBytes: 250000,
  });
  if (!fetched.ok) {
    results.push({ url, ok: false, reason: fetched.reason });
    continue;
  }
  const text = fetched.text;
  const year2026 = pageSupportsExaminationPeriod(text, 2026);
  const year2022 = pageSupportsExaminationPeriod(text, 2022);
  const yearInNavOnly =
    /\b2026\b/.test(text) &&
    !pageSupportsExaminationPeriod(text.replace(/\b20[2-3]\d\b/g, (y, offset) => {
      // keep years that appear near wassce/exam/sitting
      const window = text.slice(Math.max(0, offset - 40), offset + 40);
      return /wassce|bece|examination|sitting|candidates|regulations?/i.test(window) ? y : "XXXX";
    }), 2026);
  results.push({
    url: fetched.url,
    ok: true,
    title: fetched.title?.slice(0, 80) ?? null,
    textLen: text.length,
    supports2026: year2026,
    supports2022: year2022,
    hasMobilePhone: /mobile\s+phone|cell\s+phone|electronic\s+device/i.test(text),
    hasExamHall: /examination\s+hall|exam\s+hall/i.test(text),
    yearMentions: [...text.matchAll(/\b(20[2-3]\d)\b/g)].slice(0, 12).map((m) => m[1]),
    excerpt: text.slice(0, 280).replace(/\s+/g, " "),
  });
}

const question =
  "For Ghana WASSCE school candidates in 2026, what are the official rules about taking mobile phones into the examination hall?";
const scope = parseExamScopeFromQuestion({
  question,
  countryCode: "GH",
  curriculumCode: "wassce",
  subjectId: "11111111-1111-4111-8111-111111111111",
});

const hits = [];
for (const row of results) {
  if (!row.ok) continue;
  const fetchedAgain = await fetchTrustedPage({
    url: row.url,
    allowedHosts: hosts,
    timeoutMs: 8000,
    maxBytes: 250000,
  });
  if (!fetchedAgain.ok) continue;
  hits.push({
    url: fetchedAgain.url,
    title: fetchedAgain.title || row.url,
    snippet: "",
    content: fetchedAgain.text,
    summary: fetchedAgain.text.slice(0, 200),
    publishedAt: null,
  });
}

const assessment = assessExternalEvidence({
  question,
  answer: hits.map((h) => h.content).join("\n").slice(0, 1200),
  scope,
  hits,
});

console.log(
  JSON.stringify(
    {
      scope: {
        period: scope.examinationPeriod,
        category: scope.candidateCategory,
        qualification: scope.qualification,
      },
      authorityHostCount: examAuthorityHostsForCountry("GH").length,
      pages: results,
      assessmentLevel: assessment.level,
      citationCount: assessment.citations.length,
      unsupportedTokenCount: assessment.unsupportedAnswerTokens.length,
    },
    null,
    2,
  ),
);
