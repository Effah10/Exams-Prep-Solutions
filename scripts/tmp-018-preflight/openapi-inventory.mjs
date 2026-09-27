// Read-only: one GET of the PostgREST OpenAPI description (schema metadata, no rows).
// Prints table/RPC names and RPC argument names only. Never prints keys.
import fs from "node:fs";

const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8").split(/\r?\n/)
    .filter((line) => /^[A-Z_]+=/.test(line))
    .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1).trim().replace(/^"|"$/g, "")]),
);
const url = env.NEXT_PUBLIC_SUPABASE_URL;
const key = env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error("Missing Supabase URL or key in .env.local");

const res = await fetch(`${url}/rest/v1/`, {
  method: "GET",
  headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/openapi+json" },
});
if (!res.ok) throw new Error(`OpenAPI request failed: ${res.status}`);
const spec = await res.json();

const tables = [];
const rpcs = [];
for (const [p, ops] of Object.entries(spec.paths ?? {})) {
  if (p === "/") continue;
  if (p.startsWith("/rpc/")) {
    const op = ops.post ?? ops.get;
    const body = op?.parameters?.find((x) => x.in === "body");
    const ref = body?.schema?.properties ? Object.keys(body.schema.properties) : [];
    const args = ref.length ? ref : (op?.parameters ?? []).filter((x) => x.in === "query").map((x) => x.name);
    rpcs.push(`${p.slice(5)}(${args.join(", ")})`);
  } else {
    tables.push(p.slice(1));
  }
}
console.log(`host: ${new URL(url).host}`);
console.log(`tables/views (${tables.length}):`);
console.log(tables.sort().join("\n"));
console.log(`\nrpc (${rpcs.length}):`);
console.log(rpcs.sort().join("\n"));
