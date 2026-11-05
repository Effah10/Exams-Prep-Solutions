/**
 * Same-path PDF fetch/extract diagnostics (no Tavily/model; uses fetchTrustedPage only).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { X509Certificate } from "node:crypto";
import { lookup } from "node:dns/promises";
import https from "node:https";
import { isIP } from "node:net";
import tls from "node:tls";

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

const { fetchTrustedPage, authorityHosts, extractSameHostPdfLinks, parsePublicHttpsUrl, assertPublicDestination, urlAllowedByPolicy } =
  await import(pathToFileURL(join(root, "src/lib/tutor/external/ssrf.ts")).href);
const { inspectTutorPdf, extractTutorPdf } = await import(
  pathToFileURL(join(root, "src/lib/tutor/knowledge/pdf-extract.ts")).href
);
const { assessExternalEvidence } = await import(
  pathToFileURL(join(root, "src/lib/tutor/external/evidence.ts")).href
);
const { pageSupportsExaminationPeriod, parseExamScopeFromQuestion, buildEducationalSearchQuery } = await import(
  pathToFileURL(join(root, "src/lib/tutor/external/period.ts")).href
);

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

function isPrivateIp(ip) {
  if (ip.includes(":")) {
    const n = ip.toLowerCase();
    return n === "::1" || n.startsWith("fc") || n.startsWith("fd") || n.startsWith("fe80") || n.startsWith("::ffff:");
  }
  return /^0\.|^10\.|^127\.|^169\.254\.|^172\.(1[6-9]|2\d|3[0-1])\.|^192\.168\.|^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./.test(
    ip,
  );
}

async function aiaPems(hostname) {
  const leafPem = await new Promise((resolve) => {
    const socket = tls.connect({ host: hostname, port: 443, servername: hostname, rejectUnauthorized: false, timeout: 5000 }, () => {
      try {
        const raw = socket.getPeerCertificate(true).raw;
        resolve(raw ? new X509Certificate(raw).toString() : null);
      } catch {
        resolve(null);
      } finally {
        socket.end();
      }
    });
    socket.on("error", () => resolve(null));
    socket.on("timeout", () => {
      socket.destroy();
      resolve(null);
    });
  });
  if (!leafPem) return [];
  const leaf = new X509Certificate(leafPem);
  const uris = [...String(leaf.infoAccess ?? "").matchAll(/URI:(\S+)/g)].map((m) => m[1]).filter((u) => /^https?:\/\//i.test(u));
  const pems = [];
  for (const uri of uris.slice(0, 3)) {
    try {
      const u = new URL(uri);
      if (!(await assertPublicDestination(u.hostname))) continue;
      const res = await fetch(uri, { redirect: "error", signal: AbortSignal.timeout(5000) });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength < 64 || buf.byteLength > 64000) continue;
      const asText = buf.toString("utf8");
      pems.push(asText.includes("BEGIN CERTIFICATE") ? asText : new X509Certificate(buf).toString());
    } catch {
      /* skip */
    }
  }
  return pems;
}

function httpsGetBytes(url, ca, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { ca: [...tls.rootCertificates, ...ca], servername: url.hostname, headers: { Accept: "*/*" }, timeout: timeoutMs },
      (res) => {
        const chunks = [];
        let total = 0;
        res.on("data", (c) => {
          total += c.length;
          if (total > 2_000_000) {
            req.destroy();
            reject(new Error("too_large"));
            return;
          }
          chunks.push(c);
        });
        res.on("end", () =>
          resolve({
            status: res.statusCode || 0,
            body: Buffer.concat(chunks),
            headers: res.headers,
          }),
        );
      },
    );
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("timeout"));
    });
  });
}

async function getWithAia(rawUrl, timeoutMs) {
  const url = new URL(rawUrl);
  try {
    return await httpsGetBytes(url, [], timeoutMs);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (!/certificate|UNABLE_TO_VERIFY|CERT_/i.test(msg + String(error?.cause ?? ""))) throw error;
    const ca = await aiaPems(url.hostname);
    return httpsGetBytes(url, ca, timeoutMs);
  }
}

const page = await fetchTrustedPage({ url: pdfUrl, allowedHosts: hosts, timeoutMs: 25000, maxBytes: 500000 });
const runtime = page.ok
  ? {
      ok: true,
      url: page.url,
      title: page.title,
      textLen: page.text.length,
      supports2026: pageSupportsExaminationPeriod(page.text, 2026),
      categoryHints: {
        private: /private\s+candidates?/i.test(page.text),
        pc2: /\bPC-?2\b/i.test(page.text),
        school: /school\s+candidates?/i.test(page.text),
      },
      mobileSnippets: [...page.text.matchAll(/.{0,80}mobile\s+phones?.{0,140}/gi)].slice(0, 8).map((m) => m[0].replace(/\s+/g, " ")),
      hallSnippets: [...page.text.matchAll(/.{0,80}examination\s+hall.{0,140}/gi)].slice(0, 8).map((m) => m[0].replace(/\s+/g, " ")),
    }
  : { ok: false, reason: page.reason };

let deep = null;
if (page.ok) {
  const raw = await getWithAia(pdfUrl, 25000);
  const bytes = new Uint8Array(raw.body);
  const inspected = await inspectTutorPdf(bytes, { deadlineMs: 12000, maxPages: 500 });
  const pageEnd = inspected.ok ? Math.min(inspected.pageCount, 40) : 0;
  const full = inspected.ok
    ? await extractTutorPdf(bytes, { deadlineMs: 25000, pageStart: 1, pageEnd })
    : null;
  const fullText = full?.ok
    ? (full.text || full.sections.map((s) => s.bodyText).join("\n")).replace(/\s+/g, " ").trim()
    : "";
  const banished = [
    ...fullText.matchAll(
      /.{0,70}(mobile\s+phones?|cellular\s+phones?|electronic\s+(?:communication\s+)?devices?).{0,180}/gi,
    ),
  ].map((m) => m[0].replace(/\s+/g, " "));
  const ruleChunks = banished.filter((s) =>
    /hall|not\s+allowed|must\s+not|prohibited|forbidden|bring|taken\s+into|examination\s+room|warning/i.test(s),
  );
  const evidenceAnswer =
    ruleChunks[0] || "Private candidates must not take mobile phones into the examination hall.";
  const hit = (content) => ({
    url: pdfUrl,
    title: page.title,
    snippet: "",
    summary: "",
    content,
    publishedAt: null,
    provider: "tavily",
  });
  const aRuntime = assessExternalEvidence({
    question,
    answer: evidenceAnswer.slice(0, 400),
    scope,
    hits: [hit(page.text)],
  });
  const aFull = assessExternalEvidence({
    question,
    answer: evidenceAnswer.slice(0, 400),
    scope,
    hits: [hit(fullText.slice(0, 400000))],
  });
  deep = {
    httpStatus: raw.status,
    byteCount: bytes.byteLength,
    pageCount: inspected.ok ? inspected.pageCount : null,
    runtimePagesCap: 12,
    fullExtractPages: pageEnd,
    fullExtractLen: fullText.length,
    runtimeTextLen: page.text.length,
    banishedSnippets: banished.slice(0, 15),
    ruleChunks,
    assessmentRuntime: { level: aRuntime.level, unsupported: aRuntime.unsupportedAnswerTokens },
    assessmentFull: { level: aFull.level, unsupported: aFull.unsupportedAnswerTokens },
    specialWarningRuntime: (page.text.match(/SPECIAL WARNING[\s\S]{0,500}/i) || [null])[0],
    specialWarningFull: (fullText.match(/SPECIAL WARNING[\s\S]{0,500}/i) || [null])[0],
  };
}

async function probeHtml(url) {
  const trusted = await fetchTrustedPage({ url, allowedHosts: hosts, timeoutMs: 15000, maxBytes: 250000 });
  let rawHtml = null;
  try {
    const raw = await getWithAia(url, 15000);
    rawHtml = raw.body.toString("utf8");
  } catch (error) {
    rawHtml = null;
  }
  return {
    url,
    trustedOk: trusted.ok,
    trustedLinked: trusted.ok ? trusted.linkedPdfUrls : [],
    textLen: trusted.ok ? trusted.text.length : 0,
    hrefFromRaw: rawHtml ? extractSameHostPdfLinks(rawHtml, url, hosts) : [],
    barePdfUrls: rawHtml ? [...new Set([...rawHtml.matchAll(/https?:\/\/[^\s"'<>]+\.pdf/gi)].map((m) => m[0]))].slice(0, 10) : [],
    pdfMentions: rawHtml
      ? [...new Set([...rawHtml.matchAll(/UPDATED-2026-PC|PC-2-REG|REG\.?-?\s*MANUAL|\.pdf/gi)].map((m) => m[0]))].slice(0, 20)
      : [],
  };
}

const htmlProbes = [];
for (const url of [
  "https://waecgh.org/home/wassce-private/",
  "https://waecgh.org/category/wassce/",
  "https://waecgh.org/",
  "https://waecgh.org/home/wassce-school/",
]) {
  htmlProbes.push(await probeHtml(url));
}

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const cache = await admin
  .from("tutor_external_search_cache")
  .select("hits,domain_policy_version,created_at,provider")
  .eq("domain_policy_version", "gh-waec-v2")
  .order("created_at", { ascending: false })
  .limit(5);

const cacheSummary = (cache.data ?? []).map((row) => {
  const hits = Array.isArray(row.hits) ? row.hits : [];
  return {
    createdAt: row.created_at,
    provider: row.provider,
    urls: hits.map((h) => h?.url),
    hasTargetPdf: hits.some((h) => typeof h?.url === "string" && /UPDATED-2026-PC-2-REG/i.test(h.url)),
    anyPdf: hits.some((h) => typeof h?.url === "string" && /\.pdf(\?|$)/i.test(h.url)),
  };
});

const out = {
  queryWouldBe: buildEducationalSearchQuery(scope, question),
  scope,
  runtimeFetch: runtime,
  deep,
  htmlProbes,
  cacheSummary,
};
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), "pdf-deep-out.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
