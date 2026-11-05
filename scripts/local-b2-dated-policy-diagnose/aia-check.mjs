import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { X509Certificate } from "node:crypto";
import tls from "node:tls";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const { fetchTrustedPage, authorityHosts, parseAiaCertificateUrl, assertPublicDestination } = await import(
  pathToFileURL(join(root, "src/lib/tutor/external/ssrf.ts")).href
);

const hostname = "waecgh.org";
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
});
const leaf = new X509Certificate(leafPem);
const uris = [...String(leaf.infoAccess ?? "").matchAll(/URI:(\S+)/g)].map((m) => m[1]);
const uriResults = [];
for (const uri of uris) {
  const parsed = parseAiaCertificateUrl(uri);
  const publicOk = parsed ? await assertPublicDestination(parsed.hostname) : false;
  let fetchInfo = null;
  try {
    const res = await fetch(uri, { redirect: "manual", signal: AbortSignal.timeout(5000) });
    fetchInfo = {
      status: res.status,
      location: res.headers.get("location"),
      type: res.headers.get("content-type"),
      len: Number(res.headers.get("content-length") || 0),
    };
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      fetchInfo.bytes = buf.byteLength;
      fetchInfo.pemLike = buf.toString("utf8").includes("BEGIN CERTIFICATE");
      try {
        fetchInfo.x509 = Boolean(new X509Certificate(buf).toString());
      } catch (e) {
        fetchInfo.x509Error = String(e.message || e);
      }
    }
  } catch (e) {
    fetchInfo = { error: String(e.message || e) };
  }
  uriResults.push({ uri, parsed: parsed?.toString() ?? null, publicOk, fetchInfo });
}

const page = await fetchTrustedPage({
  url: "https://waecgh.org/home/wassce-private/",
  allowedHosts: authorityHosts("GH"),
  timeoutMs: 15000,
  maxBytes: 400000,
});
console.log(JSON.stringify({ uris, uriResults, page: page.ok ? { ok: true, pdfs: page.linkedPdfUrls } : page }, null, 2));
