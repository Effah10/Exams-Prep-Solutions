const base = process.argv[2] ?? "http://localhost:3001";
const paths = [
  "/admin",
  "/admin/",
  "/admin/dashboard",
  "/admin/team",
  "/admin/does-not-exist",
  "/admin/login",
  "/admin/login?next=/admin",
  "/admin/login?next=https://evil.example",
  "/admin/login?next=//evil.example",
  "/admin/invite",
];

for (const path of paths) {
  const res = await fetch(base + path, { redirect: "manual" });
  const location = res.headers.get("location");
  let note = "";
  if (res.status === 200) {
    const html = await res.text();
    if (html.includes("current foundation")) note += " [OLD-NOT-FOUND]";
    if (/NEXT_HTTP_ERROR_FALLBACK;404/.test(html)) note += " [not-found]";
    note += ` [title=${html.match(/<title>([^<]*)<\/title>/)?.[1] ?? ""}]`;
    const next = html.match(/name="next"[^>]*value="([^"]*)"/)?.[1] ?? html.match(/value="([^"]*)"[^>]*name="next"/)?.[1];
    if (next !== undefined) note += ` [form next=${next}]`;
  }
  console.log(`${res.status} ${path}${location ? ` -> ${location}` : ""}${note}`);
}
