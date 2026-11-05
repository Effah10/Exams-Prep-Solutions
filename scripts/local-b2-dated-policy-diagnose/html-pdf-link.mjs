/**
 * Inspect how waecgh private page references the 2026 PC manual PDF (no Tavily).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { X509Certificate } from "node:crypto";
import https from "node:https";
import tls from "node:tls";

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

const { assertPublicDestination } = await import(pathToFileURL(join(root, "src/lib/tutor/external/ssrf.ts")).href);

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

function httpsGet(url, ca, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { ca: [...tls.rootCertificates, ...ca], servername: url.hostname, timeout: timeoutMs },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks).toString("utf8") }));
      },
    );
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("timeout"));
    });
  });
}

async function getHtml(raw) {
  const url = new URL(raw);
  try {
    return await httpsGet(url, [], 15000);
  } catch (error) {
    const msg = String(error?.message || error) + String(error?.cause || "");
    if (!/certificate|UNABLE|CERT_/i.test(msg)) throw error;
    return httpsGet(url, await aiaPems(url.hostname), 15000);
  }
}

const url = "https://waecgh.org/home/wassce-private/";
const { status, body } = await getHtml(url);
const idx = body.search(/UPDATED-2026-PC|REG\.-MANUAL|\.pdf/i);
const windows = [];
for (const re of [/UPDATED-2026-PC[\s\S]{0,200}/gi, /REG\.-MANUAL[\s\S]{0,200}/gi, /wp-content\/uploads[^"'<\s]+/gi, /href=["'][^"']+/gi]) {
  windows.push({
    re: String(re),
    matches: [...body.matchAll(re)].slice(0, 15).map((m) => m[0].slice(0, 240)),
  });
}
// surrounding context
const contexts = [];
let from = 0;
while (from < body.length) {
  const i = body.slice(from).search(/UPDATED-2026-PC|PC-2-REG|\.pdf/i);
  if (i < 0) break;
  const at = from + i;
  contexts.push(body.slice(Math.max(0, at - 180), Math.min(body.length, at + 220)).replace(/\s+/g, " "));
  from = at + 20;
  if (contexts.length >= 12) break;
}

const out = { status, len: body.length, firstIdx: idx, windows, contexts };
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), "html-pdf-link-out.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
