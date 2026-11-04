import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { TUTOR_EXTERNAL_DEFAULTS, parseTutorExternalSearchConfig } from "./config.ts";
import { createIsolatedExternalRuntime } from "./isolated-runtime.ts";
import { createMemoryExternalBudgetStore, createMemoryExternalCacheStore, createMemoryProviderQuotaStore, utcDayKey, utcMonthKey } from "./memory-store.ts";
import { TUTOR_EXTERNAL_DOMAIN_POLICY_VERSION, TUTOR_GH_CURRICULUM_HOSTS, TUTOR_GH_EXAM_AUTHORITY_HOSTS } from "./policy.ts";
import { createFakeExternalSearchProvider } from "./providers/fake.ts";
import { selectExternalSearchProvider } from "./select-provider.ts";
import { articleBodyForPeriodCheck, pageSupportsExaminationPeriod } from "./period.ts";
import { assessExternalEvidence, selectQuestionRelevantExcerpt } from "./evidence.ts";
import { categoryHubUrlForScope, runExamPolicyExternalSearch } from "./search.ts";
import {
  extractSameHostHtmlLinks,
  extractSameHostPdfLinks,
  MAX_PDF_PAGES_FOR_EXTERNAL,
  parseAiaCertificateUrl,
  parsePublicHttpsUrl,
  urlAllowedByPolicy,
} from "./ssrf.ts";
import type { TutorExternalSearchConfig } from "./config.ts";
import type { TutorExternalSearchHit } from "./types.ts";
import { TUTOR_MAX_PDF_PAGES } from "../knowledge/limits.ts";

const SUBJECT = "22222222-2222-4222-8222-222222222222";
const STUDENT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function enabledConfig(overrides: Partial<Extract<TutorExternalSearchConfig, { enabled: true }>> = {}): Extract<TutorExternalSearchConfig, { enabled: true }> {
  return {
    enabled: true,
    preferredProvider: "tavily",
    deepseekFallbackEnabled: false,
    tavilyApiKey: "tvly-test",
    deepseekApiKey: "sk-test",
    deepseekBaseUrl: "https://api.deepseek.com",
    maxResults: TUTOR_EXTERNAL_DEFAULTS.maxResults,
    timeoutMs: TUTOR_EXTERNAL_DEFAULTS.timeoutMs,
    maxBytes: TUTOR_EXTERNAL_DEFAULTS.maxBytes,
    cacheTtlHours: TUTOR_EXTERNAL_DEFAULTS.cacheTtlHours,
    studentDayLimit: 5,
    appDayLimit: 25,
    monthLimit: 300,
    deepseekMonthlySpendCapUsd: 5,
    domainPolicyVersion: TUTOR_EXTERNAL_DOMAIN_POLICY_VERSION,
    allowPaidExtraction: false,
    ...overrides,
  };
}

const POLICY_QUESTION =
  "What are the official WASSCE 2025 school candidate examination regulations about identity documents in Ghana?";

test("external search stays off by default", () => {
  const config = parseTutorExternalSearchConfig({});
  assert.equal(config.enabled, false);
});

test("confirmed Ghana WAEC hosts stay exam_authority and NaCCA stays curriculum-only", () => {
  assert.deepEqual(
    TUTOR_GH_EXAM_AUTHORITY_HOSTS.map((entry) => entry.host),
    ["waecgh.org", "ghana.waecdirect.org"],
  );
  assert.equal(TUTOR_GH_CURRICULUM_HOSTS[0]?.host, "nacca.gov.gh");
  assert.equal(TUTOR_GH_CURRICULUM_HOSTS[0]?.role, "curriculum");
});

test("SSRF helper rejects non-https and private destinations", () => {
  assert.equal(parsePublicHttpsUrl("http://waecgh.org/rules"), null);
  assert.equal(parsePublicHttpsUrl("https://127.0.0.1/secret"), null);
  assert.equal(urlAllowedByPolicy("https://evil.example/rules", TUTOR_GH_EXAM_AUTHORITY_HOSTS), null);
  assert.ok(urlAllowedByPolicy("https://www.waecgh.org/rules", TUTOR_GH_EXAM_AUTHORITY_HOSTS));
});

test("AIA certificate URLs allow public http(s) but reject private destinations", () => {
  assert.ok(parseAiaCertificateUrl("http://cert.ssl.com/issuer.cer"));
  assert.ok(parseAiaCertificateUrl("https://certs.example.com/ca.cer"));
  assert.equal(parseAiaCertificateUrl("https://127.0.0.1/ca.cer"), null);
  assert.equal(parseAiaCertificateUrl("ftp://certs.example.com/ca.cer"), null);
  assert.equal(parseAiaCertificateUrl("https://user:pass@certs.example.com/ca.cer"), null);
});

test("external PDF extraction keeps the knowledge page budget so regulation clauses are not truncated", () => {
  assert.equal(MAX_PDF_PAGES_FOR_EXTERNAL, TUTOR_MAX_PDF_PAGES);
  assert.ok(MAX_PDF_PAGES_FOR_EXTERNAL >= 29);
});

test("default maxBytes fits the observed 2026 private-candidate registration manual size", () => {
  assert.ok(TUTOR_EXTERNAL_DEFAULTS.maxBytes >= 274_747);
  assert.ok(TUTOR_EXTERNAL_DEFAULTS.maxBytes <= 500_000);
});

test("DFLIP JSON-escaped PDF embeds and category hub hrefs are discovered without hardcoding the manual URL", () => {
  const pageUrl = "https://waecgh.org/home/wassce-private/";
  const html = `
    <a href="https://waecgh.org/home/wassce-school/">School</a>
    <script>var options={"source":"https:\\/\\/waecgh.org\\/wp-content\\/uploads\\/2026\\/08\\/UPDATED-2026-PC-2-REG.-MANUAL.pdf","wpOptions":"true"};</script>
  `;
  const pdfs = extractSameHostPdfLinks(html, pageUrl, TUTOR_GH_EXAM_AUTHORITY_HOSTS);
  assert.ok(
    pdfs.some((url) => url.includes("/2026/08/UPDATED-2026-PC-2-REG.-MANUAL.pdf")),
    `expected DFLIP PDF, got ${pdfs.join(",")}`,
  );
  const hubs = extractSameHostHtmlLinks(
    `<a href="https://waecgh.org/home/wassce-private/">Private</a>`,
    "https://waecgh.org/",
    TUTOR_GH_EXAM_AUTHORITY_HOSTS,
  );
  assert.ok(hubs.some((url) => url.includes("/home/wassce-private/")));
  assert.equal(
    categoryHubUrlForScope({
      countryCode: "GH",
      curriculumCode: "wassce",
      qualification: "wassce",
      examinationPeriod: 2026,
      candidateCategory: "private",
      subjectId: SUBJECT,
    }),
    "https://waecgh.org/home/wassce-private/",
  );
});

test("cache-hit HTML without PDF still follows category hub embeds via fetchPage (no new search)", async () => {
  const privateQuestion =
    "For Ghana WASSCE private candidates in 2026, what are the official rules about taking mobile phones into the examination hall?";
  const htmlBody =
    "WASSCE 2026 private candidates registration notices are published on this page for the current sitting. Contact WAEC Ghana for centre details, fees, and the official registration manual when available.";
  const pdfBody = [
    "--- pdf-page 1 ---",
    "# PDF page 1",
    "WEST AFRICAN SENIOR SCHOOL CERTIFICATE EXAMINATION FOR PRIVATE CANDIDATES, 2026 - SECOND SERIES MANUAL FOR REGISTRATION",
    "--- pdf-page 32 ---",
    "# PDF page 32",
    "SPECIAL WARNING ON MOBILE PHONES. Under no circumstance should mobile phones be brought into the examination hall.",
    "Where a candidate is found with a mobile phone or any other electronic communication device in the examination hall, the entire results of the candidate shall be withheld.",
  ].join("\n");
  const cache = createMemoryExternalCacheStore();
  const seeded: TutorExternalSearchHit[] = [
    {
      url: "https://waecgh.org/category/wassce/",
      title: "WASSCE",
      snippet: "",
      summary: htmlBody,
      content: htmlBody,
      publishedAt: null,
      provider: "tavily",
    },
  ];
  // Seed cache by running once with fetch disabled, then manually set after key formation via a first call.
  let searched = 0;
  const provider = {
    id: "tavily" as const,
    async search() {
      searched += 1;
      return { ok: true as const, provider: "tavily" as const, hits: seeded, latencyMs: 1 };
    },
  };
  const first = await runExamPolicyExternalSearch({
    studentId: STUDENT,
    operationId: randomUUID(),
    question: privateQuestion,
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: SUBJECT,
    config: enabledConfig(),
    providers: { tavily: provider },
    budget: createMemoryExternalBudgetStore({ studentDayLimit: 5, appDayLimit: 25, monthLimit: 300 }),
    cache,
    quota: createMemoryProviderQuotaStore(),
    fetchPages: false,
  });
  assert.equal(first.searchCalled, true);
  assert.equal(searched, 1);

  const fetchPage: typeof import("./ssrf.ts").fetchTrustedPage = async (input) => {
    if (input.url.includes("UPDATED-2026-PC-2-REG")) {
      return {
        ok: true,
        url: input.url,
        title: "PDF page 1",
        text: pdfBody,
        linkedPdfUrls: [],
        linkedHtmlUrls: [],
      };
    }
    if (input.url.includes("wassce-private")) {
      return {
        ok: true,
        url: input.url,
        title: "Private",
        text: htmlBody,
        linkedPdfUrls: ["https://waecgh.org/wp-content/uploads/2026/08/UPDATED-2026-PC-2-REG.-MANUAL.pdf"],
        linkedHtmlUrls: [],
      };
    }
    return {
      ok: true,
      url: input.url,
      title: "WASSCE",
      text: htmlBody,
      linkedPdfUrls: [],
      linkedHtmlUrls: ["https://waecgh.org/home/wassce-private/"],
    };
  };

  const second = await runExamPolicyExternalSearch({
    studentId: STUDENT,
    operationId: randomUUID(),
    question: privateQuestion,
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: SUBJECT,
    config: enabledConfig(),
    providers: { tavily: provider },
    budget: createMemoryExternalBudgetStore({ studentDayLimit: 5, appDayLimit: 25, monthLimit: 300 }),
    cache,
    quota: createMemoryProviderQuotaStore(),
    fetchPages: true,
    fetchPage,
  });
  assert.equal(searched, 1, "cache hit must not call Tavily again");
  assert.equal(second.cacheHit, true);
  assert.equal(second.status, "verified_external");
  if (second.status === "verified_external") {
    const citation = second.citations.find((c) => c.url.includes("UPDATED-2026-PC-2-REG"));
    assert.ok(citation);
    assert.match(citation.title, /PRIVATE CANDIDATES, 2026/i);
    assert.deepEqual(citation.pages, [32]);
    assert.ok(citation.url.includes("#page=32"));
    assert.match(second.evidenceText, /SPECIAL WARNING ON MOBILE PHONES/i);
  }
});

test("missing examination period returns exam_period_unclear without searching", async () => {
  const runtime = createIsolatedExternalRuntime({
    config: enabledConfig(),
    providers: { tavily: createFakeExternalSearchProvider("ok", undefined, "tavily") },
  });
  const outcome = await runExamPolicyExternalSearch({
    studentId: STUDENT,
    operationId: randomUUID(),
    question: "What is the current WAEC marking scheme for essays?",
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: SUBJECT,
    config: runtime.config as Extract<TutorExternalSearchConfig, { enabled: true }>,
    providers: runtime.providers,
    budget: runtime.budget,
    cache: runtime.cache,
    quota: runtime.quota,
    fetchPages: false,
  });
  assert.equal(outcome.status, "insufficient_evidence");
  if (outcome.status === "insufficient_evidence") {
    assert.equal(outcome.reason, "exam_period_unclear");
    assert.equal(outcome.searchCalled, false);
  }
});

test("unsafe URLs are dropped and do not yield verified_external", async () => {
  const runtime = createIsolatedExternalRuntime({
    config: enabledConfig(),
    providers: { tavily: createFakeExternalSearchProvider("unsafe_url", undefined, "tavily") },
  });
  const outcome = await runExamPolicyExternalSearch({
    studentId: STUDENT,
    operationId: randomUUID(),
    question: POLICY_QUESTION,
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: SUBJECT,
    config: runtime.config as Extract<TutorExternalSearchConfig, { enabled: true }>,
    providers: runtime.providers,
    budget: runtime.budget,
    cache: runtime.cache,
    quota: runtime.quota,
    fetchPages: false,
  });
  assert.equal(outcome.status, "insufficient_evidence");
  if (outcome.status === "insufficient_evidence") assert.equal(outcome.reason, "external_no_official_evidence");
});

test("wrong-period and misleading snippets stay insufficient", async () => {
  for (const outcomeKind of ["wrong_period", "misleading_snippet"] as const) {
    const runtime = createIsolatedExternalRuntime({
      config: enabledConfig(),
      providers: { tavily: createFakeExternalSearchProvider(outcomeKind, undefined, "tavily") },
    });
    const outcome = await runExamPolicyExternalSearch({
      studentId: STUDENT,
      operationId: randomUUID(),
      question: POLICY_QUESTION,
      countryCode: "GH",
      curriculumCode: "wassce",
      subjectId: SUBJECT,
      config: runtime.config as Extract<TutorExternalSearchConfig, { enabled: true }>,
      providers: runtime.providers,
      budget: runtime.budget,
      cache: runtime.cache,
      quota: runtime.quota,
      fetchPages: false,
    });
    assert.equal(outcome.status, "insufficient_evidence");
    if (outcome.status === "insufficient_evidence") {
      assert.ok(
        outcome.reason === "external_wrong_period" || outcome.reason === "external_no_official_evidence",
        outcome.reason,
      );
    }
  }
});

test("question-relevant excerpt keeps late mobile-phone rules instead of the PDF head", () => {
  const text = [
    "--- pdf-page 1 ---",
    "# PDF page 1",
    "WEST AFRICAN SENIOR SCHOOL CERTIFICATE EXAMINATION FOR PRIVATE CANDIDATES, 2026 - SECOND SERIES MANUAL FOR REGISTRATION",
    "Please read these instructions carefully before you begin online registration.",
    "--- pdf-page 32 ---",
    "# PDF page 32",
    "SPECIAL WARNING ON MOBILE PHONES 32. Under no circumstance should mobile phones be brought into the examination hall.",
    "Where a candidate is found with a mobile phone or any other electronic communication device in the examination hall, the entire results of the candidate shall be withheld.",
  ].join("\n");
  const excerpt = selectQuestionRelevantExcerpt(
    text,
    "For Ghana WASSCE private candidates in 2026, what are the official rules about taking mobile phones into the examination hall?",
    700,
  );
  assert.match(excerpt, /SPECIAL WARNING ON MOBILE PHONES/i);
  assert.match(excerpt, /examination hall/i);
  assert.match(excerpt, /PRIVATE CANDIDATES,?\s*2026/i);
  assert.doesNotMatch(excerpt, /--- pdf-page/i);
  assert.doesNotMatch(excerpt, /Please read these instructions carefully before you begin online registration/i);
});

test("empty cache discovery follows private hub DFLIP PDF without seeding the manual URL", async () => {
  const privateQuestion =
    "For Ghana WASSCE private candidates in the 2026 Second Series, what are the official rules about taking mobile phones into the examination hall?";
  const htmlBody =
    "WASSCE 2026 private candidates registration notices are published for the current sitting. Contact WAEC Ghana for centre details and the official registration manual when available.";
  const hubHtml = `
    <a href="https://waecgh.org/home/wassce-private/">Private</a>
    <script>var options={"source":"https:\\/\\/waecgh.org\\/wp-content\\/uploads\\/2026\\/08\\/UPDATED-2026-PC-2-REG.-MANUAL.pdf","wpOptions":"true"};</script>
  `;
  const pdfBody = [
    "--- pdf-page 1 ---",
    "# PDF page 1",
    "WEST AFRICAN SENIOR SCHOOL CERTIFICATE EXAMINATION FOR PRIVATE CANDIDATES, 2026 - SECOND SERIES MANUAL FOR REGISTRATION",
    "Please read these instructions carefully.",
    "--- pdf-page 32 ---",
    "# PDF page 32",
    "SPECIAL WARNING ON MOBILE PHONES Under no circumstance should mobile phones be brought into the examination hall.",
    "Where a candidate is found with a mobile phone or any other electronic communication device in the examination hall, the entire results shall be withheld.",
  ].join("\n");

  const discoveryHits: TutorExternalSearchHit[] = [
    {
      url: "https://waecgh.org/category/wassce/",
      title: "WASSCE",
      snippet: "WASSCE category",
      summary: "",
      content: "",
      publishedAt: null,
      provider: "tavily",
    },
    {
      url: "https://waecgh.org/home/wassce-school/",
      title: "School",
      snippet: "School candidates",
      summary: "",
      content: "",
      publishedAt: null,
      provider: "tavily",
    },
    {
      url: "https://waecgh.org/",
      title: "WAEC Ghana",
      snippet: "Home",
      summary: "",
      content: "",
      publishedAt: null,
      provider: "tavily",
    },
  ];

  let searched = 0;
  const fetched: string[] = [];
  const provider = {
    id: "tavily" as const,
    async search() {
      searched += 1;
      return { ok: true as const, provider: "tavily" as const, hits: discoveryHits, latencyMs: 1 };
    },
  };
  const fetchPage: typeof import("./ssrf.ts").fetchTrustedPage = async (input) => {
    fetched.push(input.url);
    if (input.url.includes("UPDATED-2026-PC-2-REG")) {
      return {
        ok: true,
        url: input.url,
        title: "WEST AFRICAN SENIOR SCHOOL CERTIFICATE EXAMINATION FOR PRIVATE CANDIDATES, 2026 - SECOND SERIES MANUAL FOR REGISTRATION",
        text: pdfBody,
        linkedPdfUrls: [],
        linkedHtmlUrls: [],
      };
    }
    if (input.url.includes("wassce-private")) {
      const linked = extractSameHostPdfLinks(hubHtml, input.url, TUTOR_GH_EXAM_AUTHORITY_HOSTS);
      return {
        ok: true,
        url: input.url,
        title: "WASSCE Private",
        text: htmlBody,
        linkedPdfUrls: linked,
        linkedHtmlUrls: [],
      };
    }
    return {
      ok: true,
      url: input.url,
      title: "WASSCE",
      text: htmlBody,
      linkedPdfUrls: [],
      linkedHtmlUrls: extractSameHostHtmlLinks(
        `<a href="https://waecgh.org/home/wassce-private/">Private</a>`,
        input.url,
        TUTOR_GH_EXAM_AUTHORITY_HOSTS,
      ),
    };
  };

  const outcome = await runExamPolicyExternalSearch({
    studentId: STUDENT,
    operationId: randomUUID(),
    question: privateQuestion,
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: SUBJECT,
    config: enabledConfig(),
    providers: { tavily: provider },
    budget: createMemoryExternalBudgetStore({ studentDayLimit: 5, appDayLimit: 25, monthLimit: 300 }),
    cache: createMemoryExternalCacheStore(),
    quota: createMemoryProviderQuotaStore(),
    fetchPages: true,
    fetchPage,
  });

  assert.equal(searched, 1);
  assert.equal(outcome.cacheHit, false);
  assert.ok(fetched.some((url) => url.includes("/home/wassce-private/")));
  assert.ok(fetched.some((url) => url.includes("UPDATED-2026-PC-2-REG")));
  assert.equal(outcome.status, "verified_external");
  if (outcome.status === "verified_external") {
    const citation = outcome.citations[0];
    assert.ok(citation);
    assert.match(citation.title, /PRIVATE CANDIDATES, 2026 - SECOND SERIES/i);
    assert.equal(citation.title.includes("PDF page"), false);
    assert.deepEqual(citation.pages, [32]);
    assert.ok(citation.url.includes("#page=32"));
    assert.equal(citation.excerpt.includes("--- pdf-page"), false);
    assert.match(citation.excerpt, /SPECIAL WARNING ON MOBILE PHONES|Under no circumstance should mobile phones/i);
    assert.match(citation.scopeLabel ?? "", /PRIVATE CANDIDATES, 2026 - SECOND SERIES/i);
  }
});

test("listing HTML plus sitting PDF does not false-conflict when the manual carries the rule", () => {
  const question =
    "For Ghana WASSCE private candidates in 2026, what are the official rules about taking mobile phones into the examination hall?";
  const listing =
    "WASSCE 2026 private candidates may find centre notices here. Calculators are allowed in some papers under separate notices.";
  const manual =
    "WEST AFRICAN SENIOR SCHOOL CERTIFICATE EXAMINATION FOR PRIVATE CANDIDATES, 2026 - SECOND SERIES. SPECIAL WARNING ON MOBILE PHONES. Under no circumstance should mobile phones be brought into the examination hall. Mobile phones are not allowed in the examination hall.";
  const assessment = assessExternalEvidence({
    question,
    answer:
      "Under no circumstance should mobile phones be brought into the examination hall. Mobile phones are not allowed in the examination hall.",
    scope: {
      countryCode: "GH",
      curriculumCode: "wassce",
      qualification: "wassce",
      examinationPeriod: 2026,
      candidateCategory: "private",
      subjectId: SUBJECT,
    },
    hits: [
      {
        url: "https://waecgh.org/category/wassce/",
        title: "WASSCE",
        snippet: "",
        summary: "",
        content: listing,
        publishedAt: null,
        provider: "tavily",
      },
      {
        url: "https://waecgh.org/wp-content/uploads/2026/08/UPDATED-2026-PC-2-REG.-MANUAL.pdf",
        title: "PC manual",
        snippet: "",
        summary: "",
        content: manual,
        publishedAt: null,
        provider: "tavily",
      },
    ],
  });
  assert.equal(assessment.level, "full");
  assert.ok(assessment.citations.every((c) => c.url.endsWith(".pdf")));
});

test("conflicting official sources stay insufficient", async () => {
  const runtime = createIsolatedExternalRuntime({
    config: enabledConfig(),
    providers: { tavily: createFakeExternalSearchProvider("conflict", undefined, "tavily") },
  });
  const outcome = await runExamPolicyExternalSearch({
    studentId: STUDENT,
    operationId: randomUUID(),
    question: "Are calculators allowed for WASSCE 2025 school candidates in Ghana mathematics papers under official regulations?",
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: SUBJECT,
    config: runtime.config as Extract<TutorExternalSearchConfig, { enabled: true }>,
    providers: runtime.providers,
    budget: runtime.budget,
    cache: runtime.cache,
    quota: runtime.quota,
    fetchPages: false,
  });
  assert.equal(outcome.status, "insufficient_evidence");
  if (outcome.status === "insufficient_evidence") assert.equal(outcome.reason, "external_conflict");
});

test("successful mocked search with page content returns verified_external citations", async () => {
  const runtime = createIsolatedExternalRuntime({
    config: enabledConfig(),
    providers: { tavily: createFakeExternalSearchProvider("ok", undefined, "tavily") },
  });
  const outcome = await runExamPolicyExternalSearch({
    studentId: STUDENT,
    operationId: randomUUID(),
    question: POLICY_QUESTION,
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: SUBJECT,
    config: runtime.config as Extract<TutorExternalSearchConfig, { enabled: true }>,
    providers: runtime.providers,
    budget: runtime.budget,
    cache: runtime.cache,
    quota: runtime.quota,
    fetchPages: false,
  });
  assert.equal(outcome.status, "verified_external");
  if (outcome.status === "verified_external") {
    assert.ok(outcome.citations.length > 0);
    assert.equal(outcome.provider, "tavily");
    assert.equal(outcome.searchCalled, true);
  }
});

test("examination period matching ignores copyright years and requires sitting context", () => {
  assert.equal(pageSupportsExaminationPeriod("Copyright © 2026 The West African Examinations Council", 2026), false);
  assert.equal(
    pageSupportsExaminationPeriod("Updated January 12, 2026. Candidates must bring a valid ID to the centre.", 2026),
    false,
  );
  assert.equal(
    pageSupportsExaminationPeriod(
      "WASSCE 2026 school candidates must not take mobile phones into the examination hall.",
      2026,
    ),
    true,
  );
  assert.equal(
    pageSupportsExaminationPeriod(
      "WEST AFRICAN SENIOR SCHOOL CERTIFICATE EXAMINATION FOR PRIVATE CANDIDATES, 2026 - SECOND SERIES MANUAL FOR REGISTRATION",
      2026,
    ),
    true,
  );
  assert.match(articleBodyForPeriodCheck("Copyright © 2026 WAEC. WASSCE 2026 school candidates."), /wassce 2026/i);
  assert.doesNotMatch(articleBodyForPeriodCheck("Copyright © 2026 WAEC."), /2026/);
});

test("empty discovery hits are not cached before page enrichment", async () => {
  const emptyHits: TutorExternalSearchHit[] = [
    {
      url: "https://waecgh.org/home/wassce-school",
      title: "WASSCE school",
      snippet: "WASSCE 2025 school candidate regulations require identity documents.",
      summary: "WASSCE 2025 school candidate regulations require identity documents.",
      content: "",
      publishedAt: null,
      provider: "tavily",
    },
  ];
  const cache = createMemoryExternalCacheStore();
  const outcome = await runExamPolicyExternalSearch({
    studentId: STUDENT,
    operationId: randomUUID(),
    question: POLICY_QUESTION,
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: SUBJECT,
    config: enabledConfig(),
    providers: { tavily: createFakeExternalSearchProvider("ok", emptyHits, "tavily") },
    budget: createMemoryExternalBudgetStore({ studentDayLimit: 5, appDayLimit: 25, monthLimit: 300 }),
    cache,
    quota: createMemoryProviderQuotaStore(),
    fetchPages: false,
  });
  assert.equal(outcome.status, "insufficient_evidence");
  assert.equal(cache.map.size, 0);
  assert.equal(outcome.diagnostics.rejectReason, "missing_content");
});

test("Tavily-style snippets and summaries alone never yield verified_external when fetchPages is off", async () => {
  const snippetOnly: TutorExternalSearchHit[] = [
    {
      url: "https://waecgh.org/wassce-2025-regulations",
      title: "WASSCE 2025 school candidate regulations",
      snippet:
        "Official WASSCE 2025 school candidate regulations require a valid identity document at the examination centre in Ghana.",
      summary:
        "Official WASSCE 2025 school candidate regulations require a valid identity document at the examination centre in Ghana for the 2025 sitting.",
      content: "",
      publishedAt: "2025-02-15",
      provider: "tavily",
    },
  ];
  const runtime = createIsolatedExternalRuntime({
    config: enabledConfig(),
    providers: { tavily: createFakeExternalSearchProvider("ok", snippetOnly, "tavily") },
  });
  const outcome = await runExamPolicyExternalSearch({
    studentId: STUDENT,
    operationId: randomUUID(),
    question: POLICY_QUESTION,
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: SUBJECT,
    config: runtime.config as Extract<TutorExternalSearchConfig, { enabled: true }>,
    providers: runtime.providers,
    budget: runtime.budget,
    cache: runtime.cache,
    quota: runtime.quota,
    fetchPages: false,
  });
  assert.equal(outcome.status, "insufficient_evidence");
  if (outcome.status === "insufficient_evidence") {
    assert.equal(outcome.reason, "external_no_official_evidence");
    assert.equal(outcome.searchCalled, true);
  }
});

test("ambiguous provider timeout keeps the reservation counted and never releases it", async () => {
  const budget = createMemoryExternalBudgetStore({ studentDayLimit: 5, appDayLimit: 25, monthLimit: 300 });
  const outcome = await runExamPolicyExternalSearch({
    studentId: STUDENT,
    operationId: randomUUID(),
    question: POLICY_QUESTION,
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: SUBJECT,
    config: enabledConfig(),
    providers: { tavily: createFakeExternalSearchProvider("timeout", undefined, "tavily") },
    budget,
    cache: createMemoryExternalCacheStore(),
    quota: createMemoryProviderQuotaStore(),
    fetchPages: false,
  });
  assert.equal(outcome.status, "insufficient_evidence");
  const counts = await budget.counts({ studentId: STUDENT, dayKey: utcDayKey(), monthKey: utcMonthKey() });
  assert.equal(counts.studentDay, 1);
  assert.equal(budget.rows[0]?.status, "uncertain");
  assert.equal(budget.rows[0]?.chargeState, "uncertain");
});

test("database-style reserve failure fails closed without searching", async () => {
  const closed = createMemoryExternalBudgetStore({ studentDayLimit: 0, appDayLimit: 0, monthLimit: 0 });
  let searched = 0;
  const provider = createFakeExternalSearchProvider("ok", undefined, "tavily");
  const wrapped = {
    id: "tavily" as const,
    async search(input: Parameters<typeof provider.search>[0]) {
      searched += 1;
      return provider.search(input);
    },
  };
  const outcome = await runExamPolicyExternalSearch({
    studentId: STUDENT,
    operationId: randomUUID(),
    question: POLICY_QUESTION,
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: SUBJECT,
    config: enabledConfig(),
    providers: { tavily: wrapped },
    budget: closed,
    cache: createMemoryExternalCacheStore(),
    quota: createMemoryProviderQuotaStore(),
    fetchPages: false,
  });
  assert.equal(outcome.status, "insufficient_evidence");
  assert.equal(searched, 0);
});

test("replay of the same operation does not consume another search credit", async () => {
  const budget = createMemoryExternalBudgetStore({ studentDayLimit: 5, appDayLimit: 25, monthLimit: 300 });
  const cache = createMemoryExternalCacheStore();
  const quota = createMemoryProviderQuotaStore();
  const providers = { tavily: createFakeExternalSearchProvider("ok", undefined, "tavily") };
  const config = enabledConfig();
  const operationId = randomUUID();
  const first = await runExamPolicyExternalSearch({
    studentId: STUDENT,
    operationId,
    question: POLICY_QUESTION,
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: SUBJECT,
    config,
    providers,
    budget,
    cache,
    quota,
    fetchPages: false,
  });
  assert.equal(first.status, "verified_external");
  const second = await runExamPolicyExternalSearch({
    studentId: STUDENT,
    operationId,
    question: POLICY_QUESTION,
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: SUBJECT,
    config,
    providers,
    budget,
    cache,
    quota,
    fetchPages: false,
  });
  // Duplicate operation reservation is rejected; cache hit path avoids a second paid search when key matches.
  assert.ok(second.status === "verified_external" || (second.status === "insufficient_evidence" && second.reason === "external_search_unavailable"));
  const counts = await budget.counts({ studentId: STUDENT, dayKey: utcDayKey(), monthKey: utcMonthKey() });
  assert.equal(counts.studentDay, 1);
});

test("concurrent budget reservations enforce the student day limit", async () => {
  const budget = createMemoryExternalBudgetStore({ studentDayLimit: 2, appDayLimit: 25, monthLimit: 300 });
  const dayKey = utcDayKey();
  const monthKey = utcMonthKey();
  const results = await Promise.all(
    Array.from({ length: 6 }, (_, index) =>
      budget.reserve({
        studentId: STUDENT,
        operationId: randomUUID(),
        dayKey,
        monthKey,
      }).then((result) => ({ index, result })),
    ),
  );
  const ok = results.filter((row) => row.result.ok);
  const blocked = results.filter((row) => !row.result.ok);
  assert.equal(ok.length, 2);
  assert.equal(blocked.length, 4);
  assert.ok(blocked.every((row) => !row.result.ok && row.result.reason === "student_day_limit"));
});

test("shared month limit stops search across providers without bypass via fallback", async () => {
  const budget = createMemoryExternalBudgetStore({ studentDayLimit: 50, appDayLimit: 50, monthLimit: 1 });
  const cache = createMemoryExternalCacheStore();
  const quota = createMemoryProviderQuotaStore();
  await quota.markFreeExhausted("tavily");
  const config = enabledConfig({ deepseekFallbackEnabled: true, monthLimit: 1 });
  const providers = {
    tavily: createFakeExternalSearchProvider("ok", undefined, "tavily"),
    deepseek: createFakeExternalSearchProvider("ok", undefined, "deepseek"),
  };
  const first = await runExamPolicyExternalSearch({
    studentId: STUDENT,
    operationId: randomUUID(),
    question: POLICY_QUESTION,
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: SUBJECT,
    config,
    providers,
    budget,
    cache,
    quota,
    fetchPages: false,
  });
  assert.equal(first.status, "verified_external");
  // Different subject forces a distinct cache key so the shared month ledger is checked again.
  const second = await runExamPolicyExternalSearch({
    studentId: STUDENT,
    operationId: randomUUID(),
    question: POLICY_QUESTION,
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: "11111111-1111-4111-8111-111111111111",
    config,
    providers,
    budget,
    cache,
    quota,
    fetchPages: false,
  });
  assert.equal(second.status, "insufficient_evidence");
  if (second.status === "insufficient_evidence") assert.equal(second.reason, "external_budget_exhausted");
});

test("Tavily free exhaustion falls back to DeepSeek only when explicitly enabled", async () => {
  const quota = createMemoryProviderQuotaStore();
  await quota.markFreeExhausted("tavily");
  const tavily = createFakeExternalSearchProvider("ok", undefined, "tavily");
  const deepseek = createFakeExternalSearchProvider("ok", undefined, "deepseek");
  const disabled = await selectExternalSearchProvider({
    config: enabledConfig({ deepseekFallbackEnabled: false }),
    providers: { tavily, deepseek },
    quota,
  });
  assert.deepEqual(disabled, { error: "no_provider" });
  const enabled = await selectExternalSearchProvider({
    config: enabledConfig({ deepseekFallbackEnabled: true }),
    providers: { tavily, deepseek },
    quota,
  });
  assert.ok(!("error" in enabled));
  if (!("error" in enabled)) assert.equal(enabled.id, "deepseek");
});

test("provider free renewal returns selection to Tavily without assuming calendar month", async () => {
  const quota = createMemoryProviderQuotaStore();
  await quota.markFreeExhausted("tavily");
  await quota.markFreeRenewed("tavily");
  const selected = await selectExternalSearchProvider({
    config: enabledConfig({ deepseekFallbackEnabled: true }),
    providers: {
      tavily: createFakeExternalSearchProvider("ok", undefined, "tavily"),
      deepseek: createFakeExternalSearchProvider("ok", undefined, "deepseek"),
    },
    quota,
  });
  assert.ok(!("error" in selected));
  if (!("error" in selected)) assert.equal(selected.id, "tavily");
});

test("search provider failure is recorded against the budget and stays insufficient", async () => {
  const budget = createMemoryExternalBudgetStore({ studentDayLimit: 5, appDayLimit: 25, monthLimit: 300 });
  const outcome = await runExamPolicyExternalSearch({
    studentId: STUDENT,
    operationId: randomUUID(),
    question: POLICY_QUESTION,
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: SUBJECT,
    config: enabledConfig(),
    providers: { tavily: createFakeExternalSearchProvider("unavailable", undefined, "tavily") },
    budget,
    cache: createMemoryExternalCacheStore(),
    quota: createMemoryProviderQuotaStore(),
    fetchPages: false,
  });
  assert.equal(outcome.status, "insufficient_evidence");
  if (outcome.status === "insufficient_evidence") {
    assert.equal(outcome.reason, "external_search_unavailable");
    assert.equal(outcome.searchCalled, true);
  }
  const counts = await budget.counts({ studentId: STUDENT, dayKey: utcDayKey(), monthKey: utcMonthKey() });
  assert.equal(counts.studentDay, 1);
});

test("quota exhaustion on Tavily marks free exhausted for later routing", async () => {
  const quota = createMemoryProviderQuotaStore();
  const outcome = await runExamPolicyExternalSearch({
    studentId: STUDENT,
    operationId: randomUUID(),
    question: POLICY_QUESTION,
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: SUBJECT,
    config: enabledConfig(),
    providers: { tavily: createFakeExternalSearchProvider("quota_exhausted", undefined, "tavily") },
    budget: createMemoryExternalBudgetStore({ studentDayLimit: 5, appDayLimit: 25, monthLimit: 300 }),
    cache: createMemoryExternalCacheStore(),
    quota,
    fetchPages: false,
  });
  assert.equal(outcome.status, "insufficient_evidence");
  assert.equal(await quota.isFreeExhausted("tavily"), true);
});
