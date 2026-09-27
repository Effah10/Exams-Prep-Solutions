// Read-only GET probes of the production site. No credentials, no form posts.
const base = process.argv[2] ?? "https://exams-prep-solutions.vercel.app";
const paths = [
  "/", "/login", "/admin/login", "/admin/dashboard", "/admin/team", "/admin/audit", "/admin/support",
  "/admin/invite", "/student/dashboard", "/student/subjects", "/student/help/tickets", "/student/plans",
  "/dev/admin-team", "/dev/admin-dashboard", "/dev/student-dashboard", "/pricing",
];

for (const p of paths) {
  const res = await fetch(base + p, { redirect: "manual" });
  const loc = res.headers.get("location") ?? "";
  console.log(`${String(res.status).padEnd(4)} ${p.padEnd(24)} ${loc ? "-> " + loc.replace(base, "") : ""}`);
}

// Which Supabase project does the shipped client bundle target?
const html = await (await fetch(base + "/admin/login")).text();
const chunks = [...html.matchAll(/src="(\/_next\/static\/[^"]+\.js)"/g)].map((m) => m[1]);
const refs = new Set();
for (const c of chunks) {
  const js = await (await fetch(base + c)).text();
  for (const m of js.matchAll(/https:\/\/([a-z0-9]{20})\.supabase\.co/g)) refs.add(m[1]);
}
console.log(`\nclient chunks scanned: ${chunks.length}; Supabase refs in bundle: ${[...refs].join(", ") || "(none found)"}`);
console.log(`admin login page mentions: ${/admin/i.test(html) ? "admin" : "?"}; invite-unavailable text shipped: ${/Invitations are unavailable/i.test(html)}`);
