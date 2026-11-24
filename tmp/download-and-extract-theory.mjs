import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const envText = execSync("npx supabase status -o env", { encoding: "utf8" });
const env = Object.fromEntries(
  envText
    .split(/\r?\n/)
    .map((line) => line.match(/^([A-Z0-9_]+)="?(.*?)"?\s*$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
);

if (!/^https?:\/\/127\.0\.0\.1(:|\/)/.test(env.API_URL || "") && !/^https?:\/\/localhost(:|\/)/.test(env.API_URL || "")) {
  throw new Error(`Refusing non-local API_URL: ${env.API_URL}`);
}

const { createClient } = await import("@supabase/supabase-js");
const supabase = createClient(env.API_URL, env.SERVICE_ROLE_KEY);
const storagePath =
  "0d375f82-dafa-4e5f-ada0-e0dbb6a66e06/ba2f17628302c0804b47830aab3a7bf2bbbeb0a281ea8b53b94ead399d69993d.docx";

const { data: buckets } = await supabase.storage.listBuckets();
console.log(
  "BUCKETS",
  (buckets ?? []).map((b) => b.name),
);

let downloaded = null;
let usedBucket = null;
for (const bucket of buckets ?? []) {
  const { data, error } = await supabase.storage.from(bucket.name).download(storagePath);
  if (!error && data) {
    downloaded = data;
    usedBucket = bucket.name;
    break;
  }
}
if (!downloaded) {
  // try common short path / list
  for (const bucket of buckets ?? []) {
    const { data: files } = await supabase.storage.from(bucket.name).list("0d375f82-dafa-4e5f-ada0-e0dbb6a66e06", { limit: 20 });
    console.log("LIST", bucket.name, files?.map((f) => f.name));
  }
  throw new Error("download failed");
}

const buf = Buffer.from(await downloaded.arrayBuffer());
const outDocx = path.join("tmp", "COMPLETE-2025-local.docx");
fs.writeFileSync(outDocx, buf);
console.log("WROTE", outDocx, buf.length, "from", usedBucket);

// Dynamic import of extractor (tsx path)
const require = createRequire(import.meta.url);
// Use compiled-less import via node --experimental-strip-types from a child
fs.writeFileSync(
  path.join("tmp", "run-extract.mjs"),
  `
import fs from "node:fs";
import { extractPaperDocx } from "../src/lib/import/docx/index.ts";
const bytes = fs.readFileSync("./tmp/COMPLETE-2025-local.docx");
const out = extractPaperDocx(bytes);
if (out.status === "rejected") {
  console.log(JSON.stringify({ status: out.status, code: out.code }, null, 2));
  process.exit(1);
}
const theory = out.result.sections.find((s) => s.kind === "theory");
const report = {
  contentKind: out.result.contentKind,
  summary: out.result.summary,
  theoryQuestions: theory?.extraction.questions.map((q) => ({
    sourceNumber: q.sourceNumber,
    sourceLabel: q.sourceLabel,
    section: q.section,
    prompt: (q.prompt || q.parts?.[0]?.prompt || "").slice(0, 140),
    parts: q.parts?.length ?? 0,
    warnings: q.warnings.map((w) => w.code),
  })),
  theorySharedPromptCount: theory?.extraction.sharedPrompts?.length ?? 0,
  theorySharedPromptPreview: (theory?.extraction.sharedPrompts ?? []).slice(0, 12).map((b) => (b.text || "").slice(0, 120)),
  theorySections: theory?.extraction.sections?.map((s) => ({
    label: s.label,
    title: s.title,
    shared: (s.sharedPrompts ?? []).slice(0, 8).map((b) => (b.text || "").slice(0, 100)),
  })),
  theoryDocumentWarnings: theory?.extraction.documentWarnings ?? [],
};
fs.writeFileSync("./tmp/complete-theory-extract.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
`,
);
console.log("Wrote runner; execute with tsx");
