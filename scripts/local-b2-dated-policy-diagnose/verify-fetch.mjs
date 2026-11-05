/** Free fetch verification after TLS/PDF fixes. No Tavily. */
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const { fetchTrustedPage, authorityHosts } = await import(pathToFileURL(join(root, "src/lib/tutor/external/ssrf.ts")).href);
const { pageSupportsExaminationPeriod } = await import(pathToFileURL(join(root, "src/lib/tutor/external/period.ts")).href);
const { assessExternalEvidence } = await import(pathToFileURL(join(root, "src/lib/tutor/external/evidence.ts")).href);

const hosts = authorityHosts("GH");
const targets = [
  "https://waecgh.org/home/wassce-school",
  "https://waecgh.org/wp-content/uploads/2026/08/UPDATED-2026-PC-2-REG.-MANUAL.pdf",
];

const rows = [];
for (const url of targets) {
  const fetched = await fetchTrustedPage({ url, allowedHosts: hosts, timeoutMs: 15000, maxBytes: 400000 });
  if (!fetched.ok) {
    rows.push({ url, ok: false, reason: fetched.reason });
    continue;
  }
  rows.push({
    url: fetched.url,
    ok: true,
    title: fetched.title.slice(0, 80),
    textLen: fetched.text.length,
    supports2026: pageSupportsExaminationPeriod(fetched.text, 2026),
    hasMobile: /mobile\s+phone|electronic\s+communication\s+device/i.test(fetched.text),
    excerpt: fetched.text.slice(0, 220).replace(/\s+/g, " "),
  });
}

const pdfRow = rows.find((row) => row.ok && /pdf/i.test(row.url || ""));
let assessment = null;
if (pdfRow?.ok) {
  const fetched = await fetchTrustedPage({
    url: "https://waecgh.org/wp-content/uploads/2026/08/UPDATED-2026-PC-2-REG.-MANUAL.pdf",
    allowedHosts: hosts,
    timeoutMs: 15000,
    maxBytes: 400000,
  });
  if (fetched.ok) {
    assessment = assessExternalEvidence({
      question:
        "For Ghana WASSCE private candidates in 2026, what are the official rules about taking mobile phones into the examination hall?",
      answer: fetched.text.slice(0, 1200),
      scope: {
        countryCode: "GH",
        curriculumCode: "wassce",
        qualification: "wassce",
        examinationPeriod: 2026,
        candidateCategory: "private",
        subjectId: "11111111-1111-4111-8111-111111111111",
      },
      hits: [
        {
          url: fetched.url,
          title: fetched.title,
          snippet: "",
          summary: "",
          content: fetched.text,
          publishedAt: null,
          provider: "tavily",
        },
      ],
    }).level;
  }
}

console.log(JSON.stringify({ rows, assessment }, null, 2));
