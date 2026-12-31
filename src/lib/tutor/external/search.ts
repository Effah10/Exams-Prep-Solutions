/**
 * Stage B2 external search orchestration for exam_policy questions only.
 * Ordinary learning supplementary paths must not call this module.
 */

import type { TutorExternalSearchConfig } from "./config.ts";
import { buildQuestionRelevantExcerpt, stripPdfExtractionMarkers } from "./citation.ts";
import { assessExternalEvidence, filterAuthorityHits, selectEvidenceBodies } from "./evidence.ts";
import { externalSearchCacheKey, utcDayKey, utcMonthKey } from "./memory-store.ts";
import { buildEducationalSearchQuery, parseExamScopeFromQuestion } from "./period.ts";
import { TUTOR_EXTERNAL_DOMAIN_POLICY_VERSION, examAuthorityHostsForCountry } from "./policy.ts";
import { selectExternalSearchProvider } from "./select-provider.ts";
import { authorityHosts, fetchTrustedPage, urlAllowedByPolicy } from "./ssrf.ts";
import type {
  TutorExamScope,
  TutorExternalBudgetStore,
  TutorExternalCacheStore,
  TutorExternalCitation,
  TutorExternalProviderQuotaStore,
  TutorExternalSearchHit,
  TutorExternalSearchProvider,
  TutorExternalSearchProviderId,
} from "./types.ts";
import { TUTOR_DEEPSEEK_SEARCH_USD_PER_REQUEST, TUTOR_EXTERNAL_MIN_CONTENT_CHARS } from "./types.ts";

type TrustedPageFetch = typeof fetchTrustedPage;

/** Safe, non-secret diagnostics for one external search attempt. */
export type TutorExternalSearchDiagnostics = {
  cacheHit: boolean;
  searchCalled: boolean;
  provider: TutorExternalSearchProviderId | null;
  hitCount: number;
  authorityHitCount: number;
  hosts: string[];
  fetch: Array<{ host: string; ok: boolean; reason?: string; contentChars: number }>;
  assessmentLevel: string | null;
  rejectReason: string | null;
};

export type TutorExternalSearchOutcome =
  | {
      status: "verified_external";
      citations: TutorExternalCitation[];
      evidenceText: string;
      provider: TutorExternalSearchProviderId;
      searchCalled: boolean;
      cacheHit: boolean;
      diagnostics: TutorExternalSearchDiagnostics;
    }
  | {
      status: "insufficient_evidence";
      reason:
        | "exam_period_unclear"
        | "external_search_unavailable"
        | "external_budget_exhausted"
        | "external_no_official_evidence"
        | "external_wrong_period"
        | "external_conflict"
        | "exam_policy_unavailable";
      provider: TutorExternalSearchProviderId | null;
      searchCalled: boolean;
      cacheHit: boolean;
      diagnostics: TutorExternalSearchDiagnostics;
    };

function hostOf(url: string) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

function emptyDiagnostics(partial?: Partial<TutorExternalSearchDiagnostics>): TutorExternalSearchDiagnostics {
  return {
    cacheHit: false,
    searchCalled: false,
    provider: null,
    hitCount: 0,
    authorityHitCount: 0,
    hosts: [],
    fetch: [],
    assessmentLevel: null,
    rejectReason: null,
    ...partial,
  };
}

function logDiagnostics(diagnostics: TutorExternalSearchDiagnostics) {
  console.info("[tutor-external]", JSON.stringify(diagnostics));
}

export async function runExamPolicyExternalSearch(input: {
  studentId: string;
  operationId: string;
  question: string;
  countryCode: string;
  curriculumCode: string;
  subjectId: string;
  config: Extract<TutorExternalSearchConfig, { enabled: true }>;
  providers: Partial<Record<TutorExternalSearchProviderId, TutorExternalSearchProvider>>;
  budget: TutorExternalBudgetStore;
  cache: TutorExternalCacheStore;
  quota: TutorExternalProviderQuotaStore;
  /** Direct HTTPS fetch of official pages when snippets lack body text (not paid extract). */
  fetchPages?: boolean;
  /** Test seam for SSRF-safe page fetch (defaults to fetchTrustedPage). */
  fetchPage?: TrustedPageFetch;
}): Promise<TutorExternalSearchOutcome> {
  const fetchPage = input.fetchPage ?? fetchTrustedPage;
  const scopeParsed = parseExamScopeFromQuestion({
    question: input.question,
    countryCode: input.countryCode,
    curriculumCode: input.curriculumCode,
    subjectId: input.subjectId,
  });
  if (scopeParsed.unclearReason === "exam_period_unclear" || scopeParsed.examinationPeriod == null) {
    const diagnostics = emptyDiagnostics({ rejectReason: "exam_period_unclear" });
    logDiagnostics(diagnostics);
    return {
      status: "insufficient_evidence",
      reason: "exam_period_unclear",
      provider: null,
      searchCalled: false,
      cacheHit: false,
      diagnostics,
    };
  }

  const hosts = examAuthorityHostsForCountry(scopeParsed.countryCode);
  if (hosts.length === 0) {
    const diagnostics = emptyDiagnostics({ rejectReason: "no_authority_hosts" });
    logDiagnostics(diagnostics);
    return {
      status: "insufficient_evidence",
      reason: "external_no_official_evidence",
      provider: null,
      searchCalled: false,
      cacheHit: false,
      diagnostics,
    };
  }

  const includeHosts = hosts.map((entry) => entry.host);
  const query = buildEducationalSearchQuery(scopeParsed, input.question);
  const cacheKey = externalSearchCacheKey({
    subjectId: scopeParsed.subjectId,
    countryCode: scopeParsed.countryCode,
    curriculumCode: scopeParsed.curriculumCode,
    qualification: scopeParsed.qualification,
    examinationPeriod: scopeParsed.examinationPeriod,
    candidateCategory: scopeParsed.candidateCategory,
    domainPolicyVersion: input.config.domainPolicyVersion || TUTOR_EXTERNAL_DOMAIN_POLICY_VERSION,
    query,
    includeHosts,
  });

  let selected: Awaited<ReturnType<typeof selectExternalSearchProvider>>;
  try {
    selected = await selectExternalSearchProvider({
      config: input.config,
      providers: input.providers,
      quota: input.quota,
    });
  } catch {
    const diagnostics = emptyDiagnostics({ rejectReason: "provider_select_failed" });
    logDiagnostics(diagnostics);
    return {
      status: "insufficient_evidence",
      reason: "external_search_unavailable",
      provider: null,
      searchCalled: false,
      cacheHit: false,
      diagnostics,
    };
  }
  if ("error" in selected) {
    const diagnostics = emptyDiagnostics({ rejectReason: "provider_unavailable", provider: null });
    logDiagnostics(diagnostics);
    return {
      status: "insufficient_evidence",
      reason: "external_search_unavailable",
      provider: null,
      searchCalled: false,
      cacheHit: false,
      diagnostics,
    };
  }

  let cached: Awaited<ReturnType<TutorExternalCacheStore["get"]>> = null;
  try {
    cached = await input.cache.get(cacheKey);
  } catch {
    cached = null;
  }

  let hits: TutorExternalSearchHit[] = [];
  let cacheHit = false;
  let searchCalled = false;
  let reservationId: string | null = null;
  let providerId = selected.id;
  let dispatched = false;

  if (cached && cached.domainPolicyVersion === input.config.domainPolicyVersion) {
    const cachedHits = revalidateHits(cached.hits, hosts);
    // Ignore discovery-only empty caches left by older builds.
    if (cachedHits.some((hit) => hit.content.trim().length >= TUTOR_EXTERNAL_MIN_CONTENT_CHARS)) {
      hits = cachedHits;
      cacheHit = true;
      providerId = cached.provider;
    }
  }

  if (!cacheHit) {
    let reserved;
    try {
      reserved = await input.budget.reserve({
        studentId: input.studentId,
        operationId: input.operationId,
        dayKey: utcDayKey(),
        monthKey: utcMonthKey(),
      });
    } catch {
      // Fail closed — never search without a durable reservation.
      const diagnostics = emptyDiagnostics({ rejectReason: "reserve_failed" });
      logDiagnostics(diagnostics);
      return {
        status: "insufficient_evidence",
        reason: "external_search_unavailable",
        provider: null,
        searchCalled: false,
        cacheHit: false,
        diagnostics,
      };
    }
    if (!reserved.ok) {
      const reason =
        reserved.reason === "operation_exists" || reserved.reason === "unavailable" || reserved.reason === "busy"
          ? ("external_search_unavailable" as const)
          : ("external_budget_exhausted" as const);
      const diagnostics = emptyDiagnostics({ rejectReason: reserved.reason });
      logDiagnostics(diagnostics);
      return {
        status: "insufficient_evidence",
        reason,
        provider: null,
        searchCalled: false,
        cacheHit: false,
        diagnostics,
      };
    }
    reservationId = reserved.reservationId;

    try {
      await input.budget.markDispatched(reservationId, selected.id);
      dispatched = true;
    } catch {
      // Reservation exists but dispatch mark failed — treat as uncertain so it is not released.
      try {
        await input.budget.markUncertain(reservationId, selected.id);
      } catch {
        /* still fail closed below */
      }
      const diagnostics = emptyDiagnostics({ provider: selected.id, rejectReason: "dispatch_failed" });
      logDiagnostics(diagnostics);
      return {
        status: "insufficient_evidence",
        reason: "external_search_unavailable",
        provider: selected.id,
        searchCalled: false,
        cacheHit: false,
        diagnostics,
      };
    }

    const searched = await selected.provider.search({
      query,
      maxResults: input.config.maxResults,
      includeHosts,
      originalQuestion: input.question.slice(0, 128),
    });
    searchCalled = true;
    providerId = searched.provider;

    if (!searched.ok) {
      if (searched.error === "quota_exhausted" && searched.provider === "tavily") {
        try {
          await input.quota.markFreeExhausted("tavily");
        } catch {
          /* quota persistence failure must not unlock another unpaid search */
        }
      }
      if (searched.error === "timeout") {
        // Ambiguous: do not release a potentially spent reservation.
        try {
          await input.budget.markUncertain(reservationId, searched.provider);
        } catch {
          /* reservation already counts while reserved/dispatched */
        }
      } else {
        try {
          await input.budget.fail(reservationId, { provider: searched.provider, cacheHit: false });
        } catch {
          /* leave as dispatched rather than inventing a free slot */
        }
      }
      const diagnostics = emptyDiagnostics({
        provider: searched.provider,
        searchCalled: true,
        rejectReason: searched.error,
      });
      logDiagnostics(diagnostics);
      return {
        status: "insufficient_evidence",
        reason: "external_search_unavailable",
        provider: searched.provider,
        searchCalled: true,
        cacheHit: false,
        diagnostics,
      };
    }

    hits = revalidateHits(searched.hits, hosts);
    try {
      await input.budget.complete(reservationId, { provider: searched.provider, cacheHit: false });
    } catch {
      // Confirmed response already received; leave ledger as dispatched rather than retrying search.
    }
    if (searched.provider === "deepseek") {
      try {
        await input.quota.addSpend("deepseek", TUTOR_DEEPSEEK_SEARCH_USD_PER_REQUEST, utcMonthKey());
      } catch {
        /* spend tracking failure must not unlock another search */
      }
    }
  }

  const fetchDiagnostics: TutorExternalSearchDiagnostics["fetch"] = [];
  let evidenceMutated = false;

  // Enrich thin discovery results with a direct official-page fetch (SSRF-safe; not paid extract).
  if ((input.fetchPages ?? true) && hits.some((hit) => hit.content.trim().length < TUTOR_EXTERNAL_MIN_CONTENT_CHARS)) {
    const enriched: TutorExternalSearchHit[] = [];
    for (const hit of hits.slice(0, input.config.maxResults)) {
      if (hit.content.trim().length >= TUTOR_EXTERNAL_MIN_CONTENT_CHARS) {
        enriched.push(hit);
        fetchDiagnostics.push({ host: hostOf(hit.url), ok: true, contentChars: hit.content.trim().length });
        continue;
      }
      const fetched = await fetchPage({
        url: hit.url,
        allowedHosts: authorityHosts(scopeParsed.countryCode),
        timeoutMs: input.config.timeoutMs,
        maxBytes: input.config.maxBytes,
      });
      if (!fetched.ok) {
        enriched.push(hit);
        fetchDiagnostics.push({ host: hostOf(hit.url), ok: false, reason: fetched.reason, contentChars: 0 });
        continue;
      }
      evidenceMutated = true;
      enriched.push({
        ...hit,
        title: hit.title || fetched.title,
        content: fetched.text,
        summary: fetched.text.slice(0, 800),
        url: fetched.url,
      });
      fetchDiagnostics.push({ host: hostOf(fetched.url), ok: true, contentChars: fetched.text.length });
    }
    hits = enriched;
  }

  // Official PDFs are often embedded (DFLIP/JSON) or linked from category hubs, not returned by search.
  // Always attempt discovery after HTML bodies exist — including cache hits that previously stored HTML only.
  if (input.fetchPages ?? true) {
    const before = hits.map((hit) => hit.url).join("\0");
    hits = await appendLinkedOfficialPdfs({
      hits,
      scope: scopeParsed,
      config: input.config,
      fetchPage,
      fetchDiagnostics,
    });
    if (hits.map((hit) => hit.url).join("\0") !== before) evidenceMutated = true;
  }

  // Cache after enrichment. Also refresh an HTML-only cache entry once PDFs are discovered (no new search).
  if (
    (searchCalled || evidenceMutated) &&
    hits.some((hit) => hit.content.trim().length >= TUTOR_EXTERNAL_MIN_CONTENT_CHARS)
  ) {
    try {
      await input.cache.set(cacheKey, {
        hits,
        provider: providerId,
        domainPolicyVersion: input.config.domainPolicyVersion,
        expiresAt: Date.now() + input.config.cacheTtlHours * 3_600_000,
      });
    } catch {
      /* cache write failure is non-fatal after a confirmed search */
    }
  }

  // Provisional grounding uses page body (content) only — never snippet/summary alone.
  // Prefer official PDFs when present so listing HTML does not dominate the draft or citations.
  const authority = filterAuthorityHits(hits, scopeParsed.countryCode);
  const withBody = authority.filter(
    (hit) => stripPdfExtractionMarkers(hit.content.trim()).length >= TUTOR_EXTERNAL_MIN_CONTENT_CHARS,
  );
  const evidenceHits = selectEvidenceBodies(withBody);
  const evidenceText = evidenceHits.map((hit) => stripPdfExtractionMarkers(hit.content.trim())).join("\n\n");

  const baseDiagnostics = emptyDiagnostics({
    cacheHit,
    searchCalled,
    provider: providerId,
    hitCount: hits.length,
    authorityHitCount: authority.length,
    hosts: [...new Set(hits.map((hit) => hostOf(hit.url)).filter(Boolean))],
    fetch: fetchDiagnostics,
  });

  if (!evidenceText) {
    const rejectReason =
      fetchDiagnostics.some((entry) => entry.reason === "tls_incomplete_chain")
        ? "missing_content_tls"
        : fetchDiagnostics.some((entry) => !entry.ok)
          ? "missing_content_fetch_failed"
          : "missing_content";
    const diagnostics = { ...baseDiagnostics, rejectReason, assessmentLevel: "none" };
    logDiagnostics(diagnostics);
    return {
      status: "insufficient_evidence",
      reason: "external_no_official_evidence",
      provider: providerId,
      searchCalled,
      cacheHit,
      diagnostics,
    };
  }

  const draftAnswer = buildQuestionRelevantExcerpt(
    evidenceHits.map((hit) => hit.content.trim()).join("\n\n"),
    input.question,
    1200,
  ).evidenceText;
  const assessment = assessExternalEvidence({
    question: input.question,
    answer: draftAnswer,
    scope: scopeParsed,
    hits: authority,
  });

  if (assessment.level === "conflict") {
    const diagnostics = { ...baseDiagnostics, assessmentLevel: assessment.level, rejectReason: "conflicting_evidence" };
    logDiagnostics(diagnostics);
    return {
      status: "insufficient_evidence",
      reason: "external_conflict",
      provider: providerId,
      searchCalled,
      cacheHit,
      diagnostics,
    };
  }
  if (assessment.level === "wrong_period") {
    const diagnostics = { ...baseDiagnostics, assessmentLevel: assessment.level, rejectReason: "examination_period" };
    logDiagnostics(diagnostics);
    return {
      status: "insufficient_evidence",
      reason: "external_wrong_period",
      provider: providerId,
      searchCalled,
      cacheHit,
      diagnostics,
    };
  }
  if (assessment.level === "curriculum_only" || assessment.level === "none" || assessment.level === "partial") {
    const rejectReason =
      assessment.level === "curriculum_only"
        ? "curriculum_only"
        : assessment.unsupportedAnswerTokens.length > 0
          ? "unsupported_answer_claims"
          : assessment.level === "partial"
            ? "partial_evidence"
            : "missing_content";
    const diagnostics = { ...baseDiagnostics, assessmentLevel: assessment.level, rejectReason };
    logDiagnostics(diagnostics);
    return {
      status: "insufficient_evidence",
      reason: "external_no_official_evidence",
      provider: providerId,
      searchCalled,
      cacheHit,
      diagnostics,
    };
  }

  void dispatched;
  const diagnostics = { ...baseDiagnostics, assessmentLevel: assessment.level, rejectReason: null };
  logDiagnostics(diagnostics);
  return {
    status: "verified_external",
    citations: assessment.citations,
    evidenceText,
    provider: providerId,
    searchCalled,
    cacheHit,
    diagnostics,
  };
}

function revalidateHits(hits: readonly TutorExternalSearchHit[], hosts: ReturnType<typeof examAuthorityHostsForCountry>) {
  return hits.filter((hit) => urlAllowedByPolicy(hit.url, hosts));
}

function isPdfUrl(url: string) {
  try {
    return /\.pdf(?:\?|$)/i.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

function pickYearPdf(urls: readonly string[], year: number | null) {
  if (year != null) {
    const matched = urls.find((href) => href.includes(String(year)));
    if (matched) return matched;
  }
  return urls[0] ?? null;
}

/** Category landing pages on WAEC Ghana that embed registration manuals (not the manual URL itself). */
export function categoryHubUrlForScope(scope: TutorExamScope): string | null {
  if (scope.countryCode !== "GH") return null;
  if (scope.qualification !== "wassce") return null;
  const host = examAuthorityHostsForCountry(scope.countryCode)[0]?.host;
  if (!host) return null;
  if (scope.candidateCategory === "private") return `https://${host}/home/wassce-private/`;
  if (scope.candidateCategory === "school") return `https://${host}/home/wassce-school/`;
  return null;
}

function categoryHubPathNeedle(scope: TutorExamScope): string | null {
  if (scope.candidateCategory === "private") return "wassce-private";
  if (scope.candidateCategory === "school") return "wassce-school";
  return null;
}

async function appendLinkedOfficialPdfs(input: {
  hits: TutorExternalSearchHit[];
  scope: TutorExamScope;
  config: Extract<TutorExternalSearchConfig, { enabled: true }>;
  fetchPage: TrustedPageFetch;
  fetchDiagnostics: TutorExternalSearchDiagnostics["fetch"];
}): Promise<TutorExternalSearchHit[]> {
  const allowed = authorityHosts(input.scope.countryCode);
  const year = input.scope.examinationPeriod;
  const hits = [...input.hits];
  if (hits.some((hit) => isPdfUrl(hit.url) && hit.content.trim().length >= TUTOR_EXTERNAL_MIN_CONTENT_CHARS)) {
    return hits;
  }

  const pagesToScan: string[] = [];
  const seenPage = new Set<string>();
  const queuePage = (url: string) => {
    if (!urlAllowedByPolicy(url, allowed)) return;
    if (isPdfUrl(url)) return;
    if (seenPage.has(url)) return;
    seenPage.add(url);
    pagesToScan.push(url);
  };

  for (const hit of hits.slice(0, input.config.maxResults)) queuePage(hit.url);
  const hub = categoryHubUrlForScope(input.scope);
  if (hub) queuePage(hub);

  const hubNeedle = categoryHubPathNeedle(input.scope);

  for (let i = 0; i < pagesToScan.length && i < input.config.maxResults + 3; i += 1) {
    const pageUrl = pagesToScan[i]!;
    const fetched = await input.fetchPage({
      url: pageUrl,
      allowedHosts: allowed,
      timeoutMs: input.config.timeoutMs,
      maxBytes: input.config.maxBytes,
    });
    if (!fetched.ok) {
      input.fetchDiagnostics.push({ host: hostOf(pageUrl), ok: false, reason: fetched.reason, contentChars: 0 });
      continue;
    }
    input.fetchDiagnostics.push({
      host: hostOf(fetched.url),
      ok: true,
      contentChars: fetched.text.length,
    });

    if (!hits.some((hit) => hit.url === fetched.url) && fetched.text.trim().length >= TUTOR_EXTERNAL_MIN_CONTENT_CHARS) {
      hits.push({
        url: fetched.url,
        title: fetched.title || fetched.url,
        snippet: "",
        summary: fetched.text.slice(0, 800),
        content: fetched.text,
        publishedAt: null,
        provider: hits[0]?.provider ?? "tavily",
      });
    }

    if (hubNeedle) {
      for (const href of fetched.linkedHtmlUrls) {
        if (href.toLocaleLowerCase("en").includes(hubNeedle)) queuePage(href);
      }
    }

    const yearPdf = pickYearPdf(fetched.linkedPdfUrls, year);
    if (!yearPdf || hits.some((hit) => hit.url === yearPdf)) continue;

    const pdfFetched = await input.fetchPage({
      url: yearPdf,
      allowedHosts: allowed,
      timeoutMs: input.config.timeoutMs,
      maxBytes: input.config.maxBytes,
    });
    if (!pdfFetched.ok) {
      input.fetchDiagnostics.push({
        host: hostOf(yearPdf),
        ok: false,
        reason: pdfFetched.reason,
        contentChars: 0,
      });
      continue;
    }
    hits.push({
      url: pdfFetched.url,
      title: pdfFetched.title || yearPdf,
      snippet: "",
      summary: pdfFetched.text.slice(0, 800),
      content: pdfFetched.text,
      publishedAt: null,
      provider: hits[0]?.provider ?? "tavily",
    });
    input.fetchDiagnostics.push({
      host: hostOf(pdfFetched.url),
      ok: true,
      contentChars: pdfFetched.text.length,
    });
    break;
  }

  return hits;
}
