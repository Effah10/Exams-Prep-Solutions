// Read-only syntax check for embedded counts with the PUBLIC anon key (GET only, no writes).
import fs from "node:fs";

const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);
const url = env.NEXT_PUBLIC_SUPABASE_URL;
const key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const headers = { apikey: key, Authorization: `Bearer ${key}` };

for (const query of [
  "subjects?select=id,slug,topics(count),questions(count),published:questions(count),drafts:questions(count)&published.status=eq.published&drafts.status=eq.draft&limit=2",
  "topics?select=id,questions(count),published:questions(count)&published.status=eq.published&limit=2",
  "subjects?select=id,slug,topics(count),active:topics(count)&active.is_active=eq.true&limit=2",
  "subjects?select=id,slug,topics(count)&nope.is_active=eq.true&limit=2",
]) {
  const res = await fetch(`${url}/rest/v1/${query}`, { headers });
  console.log(res.status, (await res.text()).slice(0, 400));
}
