import { readFileSync } from "node:fs";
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
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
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
    } catch {}
  }
  return pems;
}
function httpsGet(url, ca, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { ca: [...tls.rootCertificates, ...ca], servername: url.hostname, timeout: timeoutMs }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    });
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
  } catch (e) {
    return httpsGet(url, await aiaPems(url.hostname), 15000);
  }
}
for (const u of ["https://waecgh.org/", "https://waecgh.org/category/wassce/"]) {
  const html = await getHtml(u);
  const privateLinks = [...html.matchAll(/href=["']([^"']*wassce-private[^"']*)["']/gi)].map((m) => m[1]);
  const pdfJson = [...html.matchAll(/https:\\\/\\\/waecgh\.org\\\/wp-content\\\/uploads\\\/[^"\\]+\\.pdf/gi)].map((m) =>
    m[0].replace(/\\\//g, "/"),
  );
  console.log(JSON.stringify({ u, privateLinks: [...new Set(privateLinks)].slice(0, 10), pdfJson: [...new Set(pdfJson)].slice(0, 5) }, null, 2));
}
