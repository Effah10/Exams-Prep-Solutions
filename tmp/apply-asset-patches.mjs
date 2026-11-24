import { readFileSync, writeFileSync } from "fs";

const patches = JSON.parse(readFileSync("tmp/complete-asset-patches.json", "utf8"));
const lines = ["begin;", "select set_config('eps.import_item_internal','1',true);"];
for (const p of patches) {
  const w = JSON.stringify(p.working).replace(/'/g, "''");
  const warn = JSON.stringify(p.warnings).replace(/'/g, "''");
  lines.push(
    `update import_batch_items set working='${w}'::jsonb, warnings='${warn}'::jsonb, updated_at=now() where id='${p.id}';`,
  );
}
lines.push("commit;");
writeFileSync("tmp/apply-asset-patches.sql", `${lines.join("\n")}\n`);
console.log("patches", patches.length);
for (const p of patches) {
  console.log(
    p.source_number,
    "assets",
    (p.working.assets || []).length,
    "unsupported",
    p.warnings.filter((w) => w.code === "unsupported_content").length,
  );
}
