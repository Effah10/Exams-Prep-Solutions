/**
 * Re-run period/evidence checks on the latest gh-waec-v2 cached hits (no Tavily/model).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const env = { ...process.env };
for (const line of readFileSync(join(root, ".env.local"), "utf8").split(/\r?\n/)) {
  const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
  if (!match) continue;
  let value = match[2].trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1);
  }
  if (env[match[1]] == null || env[match[1]] === "") env[match[1]] = value;
}
for (const [k, v] of Object.entries(env)) if (process.env[k] == null) process.env[k] = v;

const { assessExternalEvidence, filterAuthorityHits } = await import(
  pathToFileURL(join(root, "src/lib/tutor/external/evidence.ts")).href
);
const { pageSupportsExaminationPeriod, parseExamScopeFromQuestion } = await import(
  pathToFileURL(join(root, "src/lib/tutor/external/period.ts")).href
);
const { fetchTrustedPage, authorityHosts, extractSameHostPdfLinks } = await import(
  pathToFileURL(join(root, "src/lib/tutor/external/ssrf.ts")).href
);

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const question =
  "For Ghana WASSCE private candidates in 2026, what are the official rules about taking mobile phones into the examination hall?";
const scope = parseExamScopeFromQuestion({
  question,
  countryCode: "GH",
  curriculumCode: "wassce",
  subjectId: "11111111-1111-4111-8111-111111111111",
});

const cache = await admin
  .from("tutor_external_search_cache")
  .select("hits,domain_policy_version,created_at")
  .eq("domain_policy_version", "gh-waec-v2")
  .order("created_at", { ascending: false })
  .limit(1)
  .maybeSingle();

const hits = Array.isArray(cache.data?.hits) ? cache.data.hits : [];
const hosts = authorityHosts("GH");

const perHit = [];
for (const hit of hits) {
  const content = typeof hit.content === "string" ? hit.content : "";
  perHit.push({
    url: hit.url,
    contentLen: content.length,
    supports2026: pageSupportsExaminationPeriod(`${hit.title}\n${content}`, 2026),
    hasMobile: /mobile\s+phone|electronic\s+communication\s+device/i.test(content),
    hasPrivate: /private\s+candidates?/i.test(content),
  });
}

const authority = filterAuthorityHits(hits, "GH");
const evidenceText = authority
  .map((h) => (h.content || "").trim())
  .filter((t) => t.length >= 120)
  .join("\n\n");
const assessment = assessExternalEvidence({
  question,
  answer: evidenceText.slice(0, 1200),
  scope,
  hits: authority,
});

// Direct PDF through same fetch path
const pdfUrl = "https://waecgh.org/wp-content/uploads/2026/08/UPDATED-2026-PC-2-REG.-MANUAL.pdf";
const pdf = await fetchTrustedPage({ url: pdfUrl, allowedHosts: hosts, timeoutMs: 20000, maxBytes: 400000 });
let pdfAssessment = null;
let pdfExcerpt = null;
if (pdf.ok) {
  pdfExcerpt = {
    title: pdf.title,
    textLen: pdf.text.length,
    supports2026: pageSupportsExaminationPeriod(pdf.text, 2026),
    hasMobile: /mobile\s+phone|electronic\s+communication\s+device/i.test(pdf.text),
    hasPrivate: /private\s+candidates?/i.test(pdf.text),
    mobileSnippet: (pdf.text.match(/[^.]*mobile phone[^.]*\./i) || [null])[0],
    specialWarning: (pdf.text.match(/SPECIAL WARNING ON MOBILE PHONES[\s\S]{0,400}/i) || [null])[0],
  };
  pdfAssessment = assessExternalEvidence({
    question,
    answer: pdf.text.slice(0, 1200),
    scope,
    hits: [
      {
        url: pdf.url,
        title: pdf.title,
        snippet: "",
        summary: "",
        content: pdf.text,
        publishedAt: null,
        provider: "tavily",
      },
    ],
  });
}

// Re-fetch one cached HTML page and list PDF links
const htmlProbe = [];
for (const url of ["https://waecgh.org/home/wassce-private/", "https://waecgh.org/category/wassce/", "https://waecgh.org/"]) {
  const page = await fetchTrustedPage({ url, allowedHosts: hosts, timeoutMs: 15000, maxBytes: 250000 });
  if (!page.ok) {
    htmlProbe.push({ url, ok: false, reason: page.reason });
    continue;
  }
  // need raw HTML for links - fetchTrustedPage already extracted; linkedPdfUrls should be set
  htmlProbe.push({
    url: page.url,
    ok: true,
    linkedPdfUrls: page.linkedPdfUrls,
    textLen: page.text.length,
    supports2026: pageSupportsExaminationPeriod(page.text, 2026),
  });
}

console.log(
  JSON.stringify(
    {
      scope,
      cachedHitCount: hits.length,
      perHit,
      cachedAssessmentLevel: assessment.level,
      cachedRejectHint: assessment.level,
      evidenceChars: evidenceText.length,
      pdfFetch: pdf.ok ? { ok: true, url: pdf.url } : { ok: false, reason: pdf.reason },
      pdfExcerpt,
      pdfAssessmentLevel: pdfAssessment?.level ?? null,
      htmlProbe,
    },
    null,
    2,
  ),
);
