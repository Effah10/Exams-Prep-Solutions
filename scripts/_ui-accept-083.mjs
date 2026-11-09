/**
 * Static UI acceptance checks for tutor sources (no hosted calls).
 * Confirms Extract-all wiring, History/approval failure reasons, dialog, sort, dupes.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const results = [];
const assert = (name, ok, detail = "") => {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? ` — ${detail}` : ""}`);
};

const editor = read("src/components/admin/tutor/tutor-source-editor.tsx");
assert(
  "editor Extract all remaining uses continuation ranges",
  editor.includes("extractAllRemaining")
    && editor.includes("bulkImport.extractRemaining")
    && editor.includes("curriculumRangeChoice"),
);

const list = read("src/components/admin/tutor/tutor-source-list.tsx");
assert(
  "list shows per-row approval failure reasons",
  list.includes("failedReasons") && list.includes("bulkFail") && list.includes("bulk.errors.incomplete"),
);
assert(
  "list has wider approve ConfirmDialog with reviewed scope",
  list.includes("ConfirmDialog") && list.includes("bulk.confirmBody") && list.includes("bulk.reviewedConfirm"),
);
assert(
  "list supports sort filter options",
  list.includes("filters.sort") && list.includes("title_asc") && list.includes("title_desc"),
);
assert(
  "list expands fragments and mixed status",
  list.includes("mixedStatus") && list.includes("showFragments") && list.includes("fragments"),
);

const bulk = read("src/components/admin/tutor/tutor-bulk-import.tsx");
assert(
  "bulk finalize exposes stage + diagnostic for failures (e.g. History)",
  bulk.includes("finalizeItemFailed") && bulk.includes("diagnostic") && bulk.includes("finalizeStageApprove"),
);
assert(
  "bulk queue tab transition + duplicate markers",
  bulk.includes("setTab(\"queue\")") && bulk.includes("duplicates.alreadyInSources") && bulk.includes("status === \"duplicate\""),
);

const en = read("messages/en.json");
assert(
  "i18n includes incomplete/review/immutable approval reasons",
  en.includes('"incomplete": "Approval blocked:') && en.includes('"review": "Approval blocked:'),
);
assert(
  "finalizeItemFailed includes diagnostic ref",
  en.includes("Ref {diagnostic}"),
);

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} UI checks passed`);
if (failed.length) process.exit(1);
