import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const { extractPaperDocx } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/index.ts")).href);
const { buildPaperImportPlan } = await import(pathToFileURL(path.join(root, "src/lib/import/theory-stage.ts")).href);

const buf = fs.readFileSync(path.join(root, "tmp/WASSCE-2020-History.docx"));
const extracted = extractPaperDocx(new Uint8Array(buf));
if (extracted.status !== "ok") throw new Error("extract failed");
const plan = buildPaperImportPlan(extracted.result);

const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();

const results = [];
for (const item of plan.theoryItems) {
  const tree = item.extracted;
  const detail = {
    n: item.sourceNumber,
    prompt: (tree.prompt ?? "").slice(0, 80),
    parts: (tree.parts ?? []).map((p) => ({
      label: p.label,
      order: p.order,
      stableKey: p.stableKey,
      promptLen: (p.prompt ?? "").length,
      prompt: (p.prompt ?? "").slice(0, 60),
      childParts: (p.parts ?? []).length,
    })),
  };
  try {
    await db.query("select public.theory_import_validate_tree($1::jsonb)", [JSON.stringify(tree)]);
    results.push({ ...detail, ok: true });
  } catch (e) {
    results.push({ ...detail, ok: false, error: String(e.message ?? e) });
  }
}

fs.writeFileSync(path.join(root, "tmp/history-theory-validate.json"), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results.map((r) => ({ n: r.n, ok: r.ok, error: r.error, parts: r.parts })), null, 2));
console.log("objectiveCount", plan.summary);
await db.end();
