// Read-only: inspect /dev page bodies and locate the Supabase host in shipped assets.
const base = "https://exams-prep-solutions.vercel.app";
const get = async (p) => {
  const ctrl = AbortSignal.timeout(20000);
  const res = await fetch(base + p, { signal: ctrl });
  return { status: res.status, body: await res.text() };
};

for (const p of ["/dev/admin-team", "/dev/admin-dashboard", "/dev/student-dashboard"]) {
  const { status, body } = await get(p);
  const fixture = /Northside Academy|Admin fixture|Verification Subject|Team &amp; permissions|Team & permissions/.test(body);
  const nf = /NEXT_HTTP_ERROR_FALLBACK;404|This page could not be found|not-found|404/.test(body);
  console.log(`${p}: status ${status}, fixture content: ${fixture}, not-found markers: ${nf}, bytes ${body.length}`);
}

const { body: html } = await get("/login");
const chunks = [...new Set([...html.matchAll(/\/_next\/static\/[^"'\s\\]+\.js/g)].map((m) => m[0]))];
const hosts = new Set();
for (const c of chunks) {
  try {
    const { body: js } = await get(c);
    for (const m of js.matchAll(/([a-z0-9]{20})\.supabase\.(co|in)/g)) hosts.add(m[1]);
  } catch { /* skip slow chunk */ }
}
for (const m of html.matchAll(/([a-z0-9]{20})\.supabase\.(co|in)/g)) hosts.add(m[1]);
console.log(`login chunks scanned: ${chunks.length}; Supabase project refs found: ${[...hosts].join(", ") || "(none)"}`);
