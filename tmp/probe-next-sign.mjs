/**
 * Mimic Next env merge: development.local should win over .env.local for overlapping keys.
 */
import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";

function parseEnv(file) {
  if (!fs.existsSync(file)) return {};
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

const base = parseEnv(".env.local");
const dev = parseEnv(".env.development.local");
// Next loads lowest→highest; development.local overrides .env.local
const merged = { ...base, ...dev };
const path =
  "e31e623b-920f-441c-a5a1-cffc40bacb64/assets/q3/19_shape-diagram_synthetic_shape-diagram-p19.svg.png";
const client = createClient(merged.NEXT_PUBLIC_SUPABASE_URL, merged.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const signed = await client.storage.from("question-imports").createSignedUrl(path, 60);
console.log(
  JSON.stringify(
    {
      host: new URL(merged.NEXT_PUBLIC_SUPABASE_URL).host,
      serviceFromDev: Boolean(dev.SUPABASE_SERVICE_ROLE_KEY),
      signedOk: !signed.error,
      signedErr: signed.error?.message || null,
      urlHost: signed.data?.signedUrl ? new URL(signed.data.signedUrl).host : null,
    },
    null,
    2,
  ),
);
