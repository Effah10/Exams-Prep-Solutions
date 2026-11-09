/**
 * Read-only pre-release checks for migration 081.
 * Does not connect to hosted Supabase or apply SQL.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Parse catalogue entries from the established source file.
const catalogueSrc = readFileSync(resolve("src/lib/content/ghana-wassce-catalogue.ts"), "utf8");
const catalogue = [...catalogueSrc.matchAll(/\{ slug: "([^"]+)", canonicalName: "([^"]+)", isCore: (true|false)/g)].map((m) => ({
  slug: m[1],
  name: m[2],
  isCore: m[3] === "true",
}));

const sql = readFileSync(resolve("supabase/migrations/20261109120000_081_ghana_wassce_subject_catalogue.sql"), "utf8");
const existing = new Set(["english-language", "mathematics", "integrated-science", "social-studies"]);
const expectedInserts = catalogue.filter((entry) => !existing.has(entry.slug));

const insertedNames = [...sql.matchAll(/^\s*'([^']+)',\s*\n\s*'([a-z0-9-]+)',/gm)].map((m) => ({ name: m[1], slug: m[2] }));
const valuesBlock = sql.slice(sql.indexOf("values"), sql.indexOf("on conflict"));

const missing = expectedInserts.filter((entry) => !insertedNames.some((row) => row.slug === entry.slug && row.name === entry.name));
const unexpected = insertedNames.filter((row) => !expectedInserts.some((entry) => entry.slug === row.slug));
const slugSet = new Set(insertedNames.map((row) => row.slug));
const activeTrueInValues = /,\s*\n\s*true,\s*\n\s*\d+/.test(valuesBlock);

// Simulate apply twice: Map keyed by slug, second pass skips conflicts.
function applyOnce(store) {
  let added = 0;
  for (const row of insertedNames) {
    if (store.has(row.slug)) continue;
    store.set(row.slug, { id: `id-${row.slug}`, name: row.name, slug: row.slug });
    added += 1;
  }
  return added;
}

const store = new Map([
  ["english-language", { id: "11111111-1111-4111-8111-111111111111", name: "English Language", slug: "english-language" }],
  ["mathematics", { id: "22222222-2222-4222-8222-222222222222", name: "Mathematics", slug: "mathematics" }],
  ["integrated-science", { id: "33333333-3333-4333-8333-333333333333", name: "Integrated Science", slug: "integrated-science" }],
  ["social-studies", { id: "44444444-4444-4444-8444-444444444444", name: "Social Studies", slug: "social-studies" }],
]);
const first = applyOnce(store);
const coreIdsBefore = [...store.values()].filter((row) => existing.has(row.slug)).map((row) => row.id);
const second = applyOnce(store);
const coreIdsAfter = [...store.values()].filter((row) => existing.has(row.slug)).map((row) => row.id);

const report = {
  catalogueSource: "src/lib/content/ghana-wassce-catalogue.ts → GHANA_WASSCE_CATALOGUE",
  catalogueCount: catalogue.length,
  expectedInserts: expectedInserts.length,
  insertedCount: insertedNames.length,
  missing,
  unexpected,
  uniqueSlugs: slugSet.size === insertedNames.length,
  mathematicsRows: {
    corePreservedOutsideInsert: !valuesBlock.includes("'mathematics',"),
    electiveOnly: insertedNames.filter((row) => row.slug.includes("math")),
    noAdditionalSlug: !sql.includes("additional-mathematics"),
    noElectiveMathematicsSlug: !sql.includes("'elective-mathematics'"),
  },
  inactiveInserts: !activeTrueInValues && /false,\s*\n\s*\d+/.test(valuesBlock),
  idempotency: {
    firstAdded: first,
    secondAdded: second,
    totalAfterTwoApplies: store.size,
    coreIdsUnchanged: JSON.stringify(coreIdsBefore) === JSON.stringify(coreIdsAfter),
  },
};

console.log(JSON.stringify(report, null, 2));

if (
  missing.length
  || unexpected.length
  || !report.uniqueSlugs
  || !report.inactiveInserts
  || first !== 55
  || second !== 0
  || !report.idempotency.coreIdsUnchanged
  || report.mathematicsRows.electiveOnly.length !== 1
) {
  process.exit(1);
}
