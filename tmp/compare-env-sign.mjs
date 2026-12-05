import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";

function parseEnv(file) {
  return Object.fromEntries(
    fs
      .readFileSync(file, "utf8")
      .replace(/^\uFEFF/, "")
      .split(/\r?\n/)
      .filter((line) => line && !line.startsWith("#"))
      .map((line) => {
        const i = line.indexOf("=");
        return [line.slice(0, i).trim(), line.slice(i + 1).replace(/^"|"$/g, "").trim()];
      }),
  );
}

const status = parseEnv("tmp/local-supabase.env");
const local = parseEnv(".env.local");
const path =
  "e31e623b-920f-441c-a5a1-cffc40bacb64/assets/q3/19_shape-diagram_synthetic_shape-diagram-p19.svg.png";

console.log(
  JSON.stringify(
    {
      statusHost: new URL(status.API_URL).host,
      dotenvHost: new URL(local.NEXT_PUBLIC_SUPABASE_URL).host,
      statusServiceLen: status.SERVICE_ROLE_KEY?.length || 0,
      dotenvServiceLen: local.SUPABASE_SERVICE_ROLE_KEY?.length || 0,
      keysEqual: status.SERVICE_ROLE_KEY === local.SUPABASE_SERVICE_ROLE_KEY,
    },
    null,
    2,
  ),
);

async function trySign(label, url, key) {
  const client = createClient(url, key || "missing", { auth: { persistSession: false, autoRefreshToken: false } });
  const result = await client.storage.from("question-imports").createSignedUrl(path, 60);
  console.log(label, result.error?.message || "ok");
}

await trySign("status+status", status.API_URL, status.SERVICE_ROLE_KEY);
await trySign("status+dotenv", status.API_URL, local.SUPABASE_SERVICE_ROLE_KEY);
await trySign("dotenv+dotenv", local.NEXT_PUBLIC_SUPABASE_URL, local.SUPABASE_SERVICE_ROLE_KEY);
await trySign("dotenv+status", local.NEXT_PUBLIC_SUPABASE_URL, status.SERVICE_ROLE_KEY);
