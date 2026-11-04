/**
 * SSRF-safe URL checks for direct page fetches.
 * HTTPS only, exact allowed hosts, public destination IPs, bounded redirects.
 * Completes incomplete TLS chains via AIA intermediates without disabling verification.
 */

import { X509Certificate } from "node:crypto";
import { lookup } from "node:dns/promises";
import https from "node:https";
import { isIP } from "node:net";
import tls from "node:tls";

import { TUTOR_MAX_PDF_PAGES } from "../knowledge/limits.ts";
import { extractTutorPdf, formatTutorPdfExtraction, inspectTutorPdf } from "../knowledge/pdf-extract.ts";
import { deriveOfficialPdfDocumentTitle } from "./citation.ts";
import { examAuthorityHostsForCountry, hostMatchesTrusted, type TutorTrustedHost } from "./policy.ts";

const PRIVATE_V4 = [
  /^0\./,
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^192\.168\./,
  /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./,
];

const AIA_CACHE = new Map<string, string[]>();
/** Keep in lockstep with knowledge PDF extract limits so regulation manuals are not truncated mid-rules. */
export const MAX_PDF_PAGES_FOR_EXTERNAL = TUTOR_MAX_PDF_PAGES;
const AIA_MAX_REDIRECTS = 2;
const AIA_MAX_BYTES = 64_000;
const AIA_TIMEOUT_MS = 5_000;

function isPrivateIp(ip: string) {
  if (ip.includes(":")) {
    const normalized = ip.toLowerCase();
    return (
      normalized === "::1" ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      normalized.startsWith("fe80") ||
      normalized.startsWith("::ffff:")
    );
  }
  return PRIVATE_V4.some((pattern) => pattern.test(ip));
}

export function parsePublicHttpsUrl(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (url.hostname === "localhost" || url.hostname.endsWith(".localhost")) return null;
  if (isIP(url.hostname) && isPrivateIp(url.hostname)) return null;
  return url;
}

export async function assertPublicDestination(hostname: string): Promise<boolean> {
  if (isIP(hostname)) return !isPrivateIp(hostname);
  try {
    const results = await lookup(hostname, { all: true, verbatim: true });
    if (results.length === 0) return false;
    return results.every((entry) => !isPrivateIp(entry.address));
  } catch {
    return false;
  }
}

export function urlAllowedByPolicy(raw: string, allowed: readonly TutorTrustedHost[]): URL | null {
  const url = parsePublicHttpsUrl(raw);
  if (!url) return null;
  if (!hostMatchesTrusted(url.hostname, allowed)) return null;
  return url;
}

function isTlsCertError(error: unknown) {
  const message = error instanceof Error ? `${error.message} ${String((error as { cause?: unknown }).cause ?? "")}` : String(error);
  return /certificate|CERT_|UNABLE_TO_VERIFY|SSL|TLS/i.test(message);
}

async function readPeerCertificatePem(hostname: string): Promise<string | null> {
  return await new Promise((resolve) => {
    const socket = tls.connect(
      { host: hostname, port: 443, servername: hostname, rejectUnauthorized: false, timeout: 5000 },
      () => {
        try {
          const raw = socket.getPeerCertificate(true).raw;
          resolve(raw ? new X509Certificate(raw).toString() : null);
        } catch {
          resolve(null);
        } finally {
          socket.end();
        }
      },
    );
    socket.on("error", () => resolve(null));
    socket.on("timeout", () => {
      socket.destroy();
      resolve(null);
    });
  });
}

/** AIA URIs may be http(s); never treat them as new trust anchors — only as intermediates beside root CAs. */
export function parseAiaCertificateUrl(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (url.hostname === "localhost" || url.hostname.endsWith(".localhost")) return null;
  if (isIP(url.hostname) && isPrivateIp(url.hostname)) return null;
  return url;
}

async function fetchAiaCertificatePem(uri: string): Promise<string | null> {
  let current = parseAiaCertificateUrl(uri);
  if (!current) return null;
  for (let hop = 0; hop <= AIA_MAX_REDIRECTS; hop += 1) {
    if (!(await assertPublicDestination(current.hostname))) return null;
    let response: Response;
    try {
      response = await fetch(current.toString(), {
        redirect: "manual",
        signal: AbortSignal.timeout(AIA_TIMEOUT_MS),
      });
    } catch {
      return null;
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location) return null;
      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        return null;
      }
      current = parseAiaCertificateUrl(next.toString());
      if (!current) return null;
      continue;
    }
    if (!response.ok) return null;
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength < 64 || buffer.byteLength > AIA_MAX_BYTES) return null;
    const asText = buffer.toString("utf8");
    if (asText.includes("BEGIN CERTIFICATE")) return asText;
    try {
      return new X509Certificate(buffer).toString();
    } catch {
      return null;
    }
  }
  return null;
}

async function aiaIntermediatePems(hostname: string): Promise<string[]> {
  const cached = AIA_CACHE.get(hostname);
  if (cached) return cached;
  const leafPem = await readPeerCertificatePem(hostname);
  if (!leafPem) return [];
  let leaf: X509Certificate;
  try {
    leaf = new X509Certificate(leafPem);
  } catch {
    return [];
  }
  const uris = [...String(leaf.infoAccess ?? "").matchAll(/URI:(\S+)/g)].map((match) => match[1]!).filter((uri) => /^https?:\/\//i.test(uri));
  const pems: string[] = [];
  for (const uri of uris.slice(0, 3)) {
    const pem = await fetchAiaCertificatePem(uri);
    if (pem) pems.push(pem);
  }
  AIA_CACHE.set(hostname, pems);
  return pems;
}

type HttpsResult = {
  status: number;
  headers: Headers;
  body: Uint8Array;
  url: string;
};

function httpsGet(url: URL, ca: readonly string[], timeoutMs: number): Promise<HttpsResult> {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        ca: [...tls.rootCertificates, ...ca],
        servername: url.hostname,
        headers: {
          Accept: "text/html,application/xhtml+xml;q=0.9,application/pdf;q=0.8,text/plain;q=0.7",
          "User-Agent": "ExamPrepSolutionsTutor/1.0",
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > 600_000) {
            req.destroy(new Error("too_large"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          const headers = new Headers();
          for (const [key, value] of Object.entries(res.headers)) {
            if (typeof value === "string") headers.set(key, value);
            else if (Array.isArray(value)) headers.set(key, value.join(", "));
          }
          resolve({
            status: res.statusCode ?? 0,
            headers,
            body: new Uint8Array(Buffer.concat(chunks)),
            url: url.toString(),
          });
        });
      },
    );
    req.on("timeout", () => req.destroy(Object.assign(new Error("timeout"), { name: "AbortError" })));
    req.on("error", reject);
  });
}

async function httpsGetWithAia(url: URL, timeoutMs: number): Promise<HttpsResult> {
  try {
    return await httpsGet(url, [], timeoutMs);
  } catch (error) {
    if (!isTlsCertError(error)) throw error;
    const intermediates = await aiaIntermediatePems(url.hostname);
    if (intermediates.length === 0) throw error;
    return await httpsGet(url, intermediates, timeoutMs);
  }
}

function htmlToText(html: string, maxBytes: number) {
  const titleMatch = html.match(/<title[^>]*>([^<]*)<\/title>/i);
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
    .replace(/<header[\s\S]*?<\/header>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxBytes);
  return { title: (titleMatch?.[1] ?? "").trim(), text };
}

/**
 * Same-host PDF URLs from official HTML/JS (href, plain URL, and JSON-escaped DFLIP/viewer embeds).
 * Discovery only — never invents a PDF path.
 */
export function extractSameHostPdfLinks(html: string, pageUrl: string, allowedHosts: readonly TutorTrustedHost[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const candidates: string[] = [];
  for (const match of html.matchAll(/\bhref\s*=\s*["']([^"']+\.pdf(?:\?[^"']*)?)["']/gi)) {
    candidates.push(match[1]!);
  }
  for (const match of html.matchAll(/https?:\\\/\\\/[^\s"'<>]+?\.pdf(?:\?[^\s"'<>]*)?/gi)) {
    candidates.push(match[0]!.replace(/\\\//g, "/"));
  }
  for (const match of html.matchAll(/https?:\/\/[^\s"'<>]+?\.pdf(?:\?[^\s"'<>]*)?/gi)) {
    candidates.push(match[0]!);
  }
  for (const match of html.matchAll(/["'](\/[^"']+\.pdf(?:\?[^"']*)?)["']/gi)) {
    candidates.push(match[1]!);
  }
  for (const raw of candidates) {
    try {
      const absolute = new URL(raw, pageUrl).toString();
      if (!urlAllowedByPolicy(absolute, allowedHosts)) continue;
      if (seen.has(absolute)) continue;
      seen.add(absolute);
      out.push(absolute);
    } catch {
      /* ignore bad href */
    }
  }
  return out.slice(0, 5);
}

/** Same-host HTML links that can lead to category registration hubs (not PDFs). */
export function extractSameHostHtmlLinks(html: string, pageUrl: string, allowedHosts: readonly TutorTrustedHost[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const match of html.matchAll(/\bhref\s*=\s*["']([^"']+)["']/gi)) {
    try {
      const absolute = new URL(match[1]!, pageUrl);
      if (!urlAllowedByPolicy(absolute.toString(), allowedHosts)) continue;
      if (/\.pdf(?:\?|$)/i.test(absolute.pathname)) continue;
      if (!/\.html?$/i.test(absolute.pathname) && !absolute.pathname.endsWith("/")) continue;
      const key = absolute.toString();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(key);
    } catch {
      /* ignore */
    }
  }
  return out.slice(0, 8);
}

async function pdfToText(bytes: Uint8Array, timeoutMs: number, maxBytes: number) {
  const deadlineMs = Math.min(timeoutMs, 12_000);
  const inspected = await inspectTutorPdf(bytes, { deadlineMs, maxPages: 500 });
  if (!inspected.ok) return { ok: false as const, reason: `pdf_${inspected.code}` };
  const pageEnd = Math.min(inspected.pageCount, MAX_PDF_PAGES_FOR_EXTERNAL);
  const extracted = await extractTutorPdf(bytes, {
    deadlineMs,
    pageStart: 1,
    pageEnd,
  });
  if (!extracted.ok) return { ok: false as const, reason: `pdf_${extracted.code}` };
  // Keep page markers so citation provenance can name the supporting PDF page(s).
  const marked = formatTutorPdfExtraction(extracted.sections).trim();
  const text = (marked || extracted.text || "").slice(0, maxBytes);
  const title = deriveOfficialPdfDocumentTitle(text, "Official examination manual");
  return { ok: true as const, title, text };
}

export async function fetchTrustedPage(input: {
  url: string;
  allowedHosts: readonly TutorTrustedHost[];
  timeoutMs: number;
  maxBytes: number;
  maxRedirects?: number;
}): Promise<
  | {
      ok: true;
      url: string;
      title: string;
      text: string;
      linkedPdfUrls: string[];
      linkedHtmlUrls: string[];
    }
  | { ok: false; reason: string }
> {
  const maxRedirects = input.maxRedirects ?? 3;
  let current = input.url;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const parsed = urlAllowedByPolicy(current, input.allowedHosts);
    if (!parsed) return { ok: false, reason: "host_not_allowed" };
    if (!(await assertPublicDestination(parsed.hostname))) return { ok: false, reason: "private_destination" };

    let response: HttpsResult;
    try {
      response = await httpsGetWithAia(parsed, input.timeoutMs);
    } catch (error) {
      const name = error instanceof Error ? error.name : "error";
      const message = error instanceof Error ? error.message : String(error);
      if (name === "AbortError" || message === "timeout") return { ok: false, reason: "timeout" };
      if (message === "too_large") return { ok: false, reason: "too_large" };
      if (isTlsCertError(error)) return { ok: false, reason: "tls_incomplete_chain" };
      return { ok: false, reason: "fetch_failed" };
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location) return { ok: false, reason: "redirect_missing" };
      current = new URL(location, parsed).toString();
      continue;
    }
    if (response.status < 200 || response.status >= 300) return { ok: false, reason: `http_${response.status}` };
    if (response.body.byteLength > input.maxBytes) return { ok: false, reason: "too_large" };

    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    const looksPdf =
      contentType.includes("application/pdf") ||
      parsed.pathname.toLowerCase().endsWith(".pdf") ||
      Buffer.from(response.body.subarray(0, 5)).toString("latin1") === "%PDF-";

    if (looksPdf) {
      const pdf = await pdfToText(response.body, input.timeoutMs, input.maxBytes);
      if (!pdf.ok) return { ok: false, reason: pdf.reason };
      if (pdf.text.length < 40) return { ok: false, reason: "empty_body" };
      return {
        ok: true,
        url: parsed.toString(),
        title: pdf.title,
        text: pdf.text,
        linkedPdfUrls: [],
        linkedHtmlUrls: [],
      };
    }

    if (!contentType.includes("text/html") && !contentType.includes("text/plain") && !contentType.includes("xhtml")) {
      return { ok: false, reason: "unsupported_content_type" };
    }
    const html = new TextDecoder("utf-8", { fatal: false }).decode(response.body);
    const { title, text } = htmlToText(html, input.maxBytes);
    if (text.length < 40) return { ok: false, reason: "empty_body" };
    return {
      ok: true,
      url: parsed.toString(),
      title,
      text,
      linkedPdfUrls: extractSameHostPdfLinks(html, parsed.toString(), input.allowedHosts),
      linkedHtmlUrls: extractSameHostHtmlLinks(html, parsed.toString(), input.allowedHosts),
    };
  }
  return { ok: false, reason: "too_many_redirects" };
}

export function authorityHosts(countryCode: string) {
  return examAuthorityHostsForCountry(countryCode);
}
