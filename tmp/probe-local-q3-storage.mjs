import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";

const env = Object.fromEntries(
  fs
    .readFileSync("tmp/local-supabase.env", "utf8")
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const i = line.indexOf("=");
      return [line.slice(0, i).trim(), line.slice(i + 1).replace(/^"|"$/g, "").trim()];
    }),
);

const path =
  "e31e623b-920f-441c-a5a1-cffc40bacb64/assets/q3/19_shape-diagram_synthetic_shape-diagram-p19.svg.png";
const service = createClient(env.API_URL, env.SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const listed = await service.storage.from("question-imports").list("e31e623b-920f-441c-a5a1-cffc40bacb64/assets/q3");
const names = (listed.data || []).map((row) => row.name);
console.log(
  JSON.stringify(
    {
      apiHost: new URL(env.API_URL).host,
      listOk: !listed.error,
      listErr: listed.error?.message || null,
      count: names.length,
      hasPng: names.includes("19_shape-diagram_synthetic_shape-diagram-p19.svg.png"),
      names: names.slice(0, 20),
    },
    null,
    2,
  ),
);

const dl = await service.storage.from("question-imports").download(path);
let bytes = 0;
if (dl.data) bytes = (await dl.data.arrayBuffer()).byteLength;
const signed = await service.storage.from("question-imports").createSignedUrl(path, 60);
console.log(
  JSON.stringify(
    {
      downloadOk: !dl.error,
      downloadErr: dl.error?.message || null,
      bytes,
      signedOk: !signed.error,
      signedErr: signed.error?.message || null,
    },
    null,
    2,
  ),
);
