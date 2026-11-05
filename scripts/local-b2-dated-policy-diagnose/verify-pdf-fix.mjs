/**
 * Verify official PDF through the same fetchTrustedPage path after the page-cap fix.
 * No Tavily / no model.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
for (const line of readFileSync(join(root, ".env.local"), "utf8").split(/\r?\n/)) {
  const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
  if (!match) continue;
  let value = match[2].trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1);
  }
  if (process.env[match[1]] == null || process.env[match[1]] === "") process.env[match[1]] = value;
}

const { fetchTrustedPage, authorityHosts, extractSameHostPdfLinks, MAX_PDF_PAGES_FOR_EXTERNAL } = await import(
  pathToFileURL(join(root, "src/lib/tutor/external/ssrf.ts")).href
);
const { assessExternalEvidence } = await import(pathToFileURL(join(root, "src/lib/tutor/external/evidence.ts")).href);
const { pageSupportsExaminationPeriod, parseExamScopeFromQuestion } = await import(
  pathToFileURL(join(root, "src/lib/tutor/external/period.ts")).href
);
const { categoryHubUrlForScope } = await import(pathToFileURL(join(root, "src/lib/tutor/external/search.ts")).href);

const pdfUrl = "https://waecgh.org/wp-content/uploads/2026/08/UPDATED-2026-PC-2-REG.-MANUAL.pdf";
const hosts = authorityHosts("GH");
const question =
  "For Ghana WASSCE private candidates in 2026, what are the official rules about taking mobile phones into the examination hall?";
const scope = parseExamScopeFromQuestion({
  question,
  countryCode: "GH",
  curriculumCode: "wassce",
  subjectId: "11111111-1111-4111-8111-111111111111",
});

const pdf = await fetchTrustedPage({ url: pdfUrl, allowedHosts: hosts, timeoutMs: 25000, maxBytes: 500000 });
const hubUrl = categoryHubUrlForScope(scope);
const hub = hubUrl ? await fetchTrustedPage({ url: hubUrl, allowedHosts: hosts, timeoutMs: 15000, maxBytes: 250000 }) : null;

let assessment = null;
if (pdf.ok) {
  const answer =
    "Under no circumstance should mobile phones be brought into the examination hall. Where a candidate is found with a mobile phone or any other electronic communication device in the examination hall, the entire results of the candidate shall be withheld.";
  assessment = assessExternalEvidence({
    question,
    answer,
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

const out = {
  maxPdfPages: MAX_PDF_PAGES_FOR_EXTERNAL,
  scope,
  pdf: pdf.ok
    ? {
        ok: true,
        url: pdf.url,
        textLen: pdf.text.length,
        supports2026: pageSupportsExaminationPeriod(pdf.text, 2026),
        hasSpecialWarning: /SPECIAL WARNING ON MOBILE PHONES/i.test(pdf.text),
        hasClause32: /Under no circumstance should mobile phones be brought into the examination hall/i.test(pdf.text),
        privateSitting: /PRIVATE CANDIDATES,\s*2026/i.test(pdf.text),
        mobileSnippet: (pdf.text.match(/SPECIAL WARNING ON MOBILE PHONES[\s\S]{0,280}/i) || [null])[0],
      }
    : { ok: false, reason: pdf.reason },
  hub: hub
    ? hub.ok
      ? {
          ok: true,
          url: hub.url,
          linkedPdfUrls: hub.linkedPdfUrls,
          discoversTargetPdf: hub.linkedPdfUrls.some((u) => u.includes("UPDATED-2026-PC-2-REG")),
        }
      : { ok: false, reason: hub.reason }
    : null,
  assessmentLevel: assessment?.level ?? null,
  unsupported: assessment?.unsupportedAnswerTokens ?? null,
};
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), "verify-pdf-fix-out.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
