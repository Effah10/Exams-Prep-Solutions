/**
 * Local-only: builds a representative 115-item bulk-import workspace payload
 * for UI verification. Does not call hosted APIs or delete content.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function item(partial) {
  return {
    localId: partial.localId,
    filename: partial.filename,
    byteSize: partial.byteSize ?? 250_000,
    contentSha256: partial.contentSha256 ?? null,
    pageCount: partial.pageCount ?? null,
    status: partial.status,
    progress: partial.progress ?? (partial.status === "failed" || partial.status === "queued" ? 0 : 100),
    errorCode: partial.errorCode ?? null,
    originalId: partial.originalId ?? null,
    curriculumFileId: partial.curriculumFileId ?? null,
    sourceId: partial.sourceId ?? null,
    extractedPageStart: partial.extractedPageStart ?? null,
    extractedPageEnd: partial.extractedPageEnd ?? null,
    pendingPageStart: partial.pendingPageStart ?? null,
    pendingPageEnd: partial.pendingPageEnd ?? null,
    identicalReuse: partial.identicalReuse === true,
    metadataConfirmed: partial.metadataConfirmed === true,
    approved: partial.approved === true,
  };
}

const long = "EPS Core Mathematics Teaching Pack 01_ Linear Equations in One Variable with Worked Examples and Teacher Notes (Client Copy).pdf";
const items = [];

for (let i = 1; i <= 70; i += 1) {
  items.push(item({
    localId: `staged-${i}`,
    filename: i === 1 ? long : `Social-Studies-Section-${i}_TV.pdf`,
    status: "staged",
    contentSha256: `${String(i).padStart(2, "0")}${"a".repeat(62)}`,
    originalId: `11111111-1111-4111-8111-${String(i).padStart(12, "0")}`,
    pageCount: 12 + (i % 20),
    extractedPageStart: 1,
    extractedPageEnd: 12 + (i % 20),
  }));
}

for (let i = 1; i <= 15; i += 1) {
  items.push(item({
    localId: `incomplete-${i}`,
    filename: i === 1 ? "LM-Chemistry-book-3-LVersion-.pdf" : `Government_YEAR-2-${i}.pdf`,
    status: "incomplete",
    contentSha256: `${String(i).padStart(2, "0")}${"b".repeat(62)}`,
    originalId: `22222222-2222-4222-8222-${String(i).padStart(12, "0")}`,
    curriculumFileId: `33333333-3333-4333-8333-${String(i).padStart(12, "0")}`,
    pageCount: i === 1 ? 283 : 67,
    extractedPageStart: 1,
    extractedPageEnd: 40,
    pendingPageStart: 41,
    pendingPageEnd: i === 1 ? 80 : 67,
  }));
}

for (let i = 1; i <= 10; i += 1) {
  items.push(item({
    localId: `failed-${i}`,
    filename: `Broken-scan-${i}.pdf`,
    status: "failed",
    errorCode: i % 2 === 0 ? "unsupported" : "scanned",
    contentSha256: `${String(i).padStart(2, "0")}${"c".repeat(62)}`,
  }));
}

for (let i = 1; i <= 10; i += 1) {
  items.push(item({
    localId: `approved-${i}`,
    filename: `EPS Core Mathematics Teaching Pack Approved ${i}.pdf`,
    status: "staged",
    approved: true,
    metadataConfirmed: true,
    contentSha256: `${String(i).padStart(2, "0")}${"d".repeat(62)}`,
    originalId: `44444444-4444-4444-8444-${String(i).padStart(12, "0")}`,
    sourceId: `55555555-5555-4555-8555-${String(i).padStart(12, "0")}`,
    pageCount: 8,
    extractedPageStart: 1,
    extractedPageEnd: 8,
  }));
}

for (let i = 1; i <= 10; i += 1) {
  items.push(item({
    localId: `queued-${i}`,
    filename: `Economics_LM_Y1_Section-${i}_TV.pdf`,
    status: i <= 2 ? "uploading" : "queued",
    progress: i <= 2 ? 25 : 0,
    byteSize: 2_110_000,
  }));
}

assert.equal(items.length, 115);

const dismissedKey = `sha:${items.find((row) => row.localId === "approved-10").contentSha256}`;
const payload = {
  version: 4,
  dismissedKeys: [dismissedKey],
  items: items.filter((row) => `sha:${row.contentSha256}` !== dismissedKey),
};

assert.equal(payload.items.length, 114);
assert.ok(payload.items.some((row) => row.filename.length > 80));
assert.ok(payload.items.some((row) => row.status === "failed"));
assert.ok(payload.items.some((row) => row.approved));
assert.ok(payload.items.some((row) => row.status === "incomplete" && row.pendingPageStart === 41));

const out = join(root, "scripts", "local-bulk-import-workspace-demo.json");
writeFileSync(out, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
console.log(`Wrote ${payload.items.length} visible items (+1 dismissed) to ${out}`);
console.log("Paste into localStorage under tutor-bulk-import-v4:<host>:<adminId> for UI verification.");
