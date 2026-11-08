import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import { abortTutorCurriculumUpload, beginTutorCurriculumUpload, completeTutorCurriculumUpload, curriculumStoragePath, curriculumUploadPath, deleteUnusedTutorCurriculumFile, extractTutorCurriculumRange, reconcileTutorCurriculumObjects, type CurriculumStore } from "./curriculum-commit.ts";
import { buildTextPdf } from "./pdf-fixture.ts";
import { tutorCurriculumFileSeal, tutorCurriculumRangeSeal } from "./pdf-seal.ts";
import { TUTOR_MAX_ORIGINAL_BYTES } from "./limits.ts";

const secret = "local-test-seal-not-a-service-credential";

function memoryStore(objects = new Map<string, Uint8Array>()): CurriculumStore & { objects: Map<string, Uint8Array> } {
  return {
    objects,
    async get(path) {
      const found = objects.get(path);
      return found ? new Uint8Array(found) : null;
    },
    async put(path, bytes) {
      if (objects.has(path)) return "exists";
      objects.set(path, new Uint8Array(bytes));
      return "stored";
    },
    async remove(path) {
      objects.delete(path);
      return true;
    },
    async sign() {
      return { token: "one-object-token" };
    },
  };
}

test("an unauthorised curriculum upload is refused before a file is reserved", async () => {
  let called = false;
  const begun = await beginTutorCurriculumUpload({
    permitted: false,
    filename: "curriculum.pdf",
    byteSize: TUTOR_MAX_ORIGINAL_BYTES + 1,
    store: memoryStore(),
    call: async () => {
      called = true;
      return { data: null, error: null };
    },
  });
  assert.deepEqual(begun, { ok: false, code: "forbidden" });
  assert.equal(called, false);
});

test("a file that is not a PDF is removed and leaves no ready record", async () => {
  const store = memoryStore();
  const fileId = "11111111-1111-4111-8111-111111111111";
  const path = curriculumUploadPath(fileId);
  const bytes = new Uint8Array(TUTOR_MAX_ORIGINAL_BYTES + 1);
  bytes.set(Buffer.from("not a pdf"));
  store.objects.set(path, bytes);
  let aborted = false;
  const completed = await completeTutorCurriculumUpload({
    permitted: true,
    fileId,
    secret,
    store,
    call: async (fn) => {
      if (fn === "admin_abort_tutor_curriculum_file") {
        aborted = true;
        return { data: { status: "aborted" }, error: null };
      }
      return { data: null, error: { message: "TUTOR_INVALID" } };
    },
  });
  assert.equal(completed.ok, false);
  if (completed.ok) return;
  assert.equal(completed.code, "malformed");
  assert.equal(aborted, true);
  assert.equal(store.objects.has(path), false);
  assert.equal(store.objects.has(curriculumStoragePath(fileId)), false);
});

test("the curriculum seal changes when the page count changes", () => {
  const sha = "a".repeat(64);
  const first = tutorCurriculumFileSeal(sha, 2_000_000, 118, "file/original.pdf", secret);
  const second = tutorCurriculumFileSeal(sha, 2_000_000, 119, "file/original.pdf", secret);
  assert.notEqual(first, second);
  const range = tutorCurriculumRangeSeal(sha, 41, 60, "--- pdf-page 41 ---\nKept", [], secret);
  const shifted = tutorCurriculumRangeSeal(sha, 1, 20, "--- pdf-page 41 ---\nKept", [], secret);
  assert.notEqual(range, shifted);
});

test("a stored range keeps PDF page 41 and a repeat does not write again", async () => {
  const pages = Array.from({ length: 60 }, (_, index) => [{ text: `Curriculum page ${index + 1}`, x: 72, y: 720 }]);
  const core = buildTextPdf(pages);
  const bytes = Buffer.alloc(TUTOR_MAX_ORIGINAL_BYTES + 1, 0x20);
  bytes.set(core);
  const sha = createHash("sha256").update(bytes).digest("hex");
  const store = memoryStore();
  const rows = new Map<string, { id: string; text: string }>();
  const call = async (fn: string, args: Record<string, unknown>) => {
    if (fn === "admin_stage_tutor_curriculum_range") {
      const key = `${args.p_page_start}-${args.p_page_end}`;
      const existing = rows.get(key);
      if (existing) return { data: { originalId: existing.id, retry: true }, error: null };
      if ([...rows.keys()].some((item) => {
        const [start, end] = item.split("-").map(Number);
        return Number(args.p_page_start) <= end && Number(args.p_page_end) >= start;
      })) return { data: null, error: { message: "TUTOR_DUPLICATE" } };
      const id = `range-${rows.size + 1}`;
      rows.set(key, { id, text: String(args.p_extraction_text) });
      return { data: { originalId: id, retry: false }, error: null };
    }
    return { data: null, error: { message: "TUTOR_INVALID" } };
  };
  store.objects.set(curriculumStoragePath("file"), bytes);
  const extracted = await extractTutorCurriculumRange({
    permitted: true,
    fileId: "file",
    pageStart: 41,
    pageEnd: 60,
    sha256: sha,
    secret,
    store,
    call,
  });
  assert.equal(extracted.ok, true);
  if (!extracted.ok) return;
  assert.equal(rows.get("41-60")?.text.includes("--- pdf-page 41 ---"), true);
  assert.equal(rows.get("41-60")?.text.includes("--- pdf-page 1 ---"), false);
  const again = await extractTutorCurriculumRange({
    permitted: true,
    fileId: "file",
    pageStart: 41,
    pageEnd: 60,
    sha256: sha,
    secret,
    store,
    call,
  });
  assert.deepEqual(again, {
    ok: true,
    originalId: extracted.originalId,
    pageStart: 41,
    pageEnd: 60,
    pageCount: 60,
    incomplete: false,
    retry: true,
  });
  assert.equal(rows.size, 1);
  const overlap = await extractTutorCurriculumRange({
    permitted: true,
    fileId: "file",
    pageStart: 50,
    pageEnd: 55,
    sha256: sha,
    secret,
    store,
    call,
  });
  assert.deepEqual(overlap, { ok: false, code: "duplicate" });
  const kept = Buffer.from(store.objects.get(curriculumStoragePath("file")) ?? []);
  await abortTutorCurriculumUpload({ fileId: "file", store, call: async () => ({ data: null, error: { message: "TUTOR_FORBIDDEN" } }) });
  assert.equal(Buffer.from(store.objects.get(curriculumStoragePath("file")) ?? []).equals(kept), true);
});

test("a busy range extract can be retried and still stores one batch", async () => {
  const bytes = buildTextPdf([[{ text: "Retry page", x: 72, y: 720 }]]);
  const sha = createHash("sha256").update(bytes).digest("hex");
  const store = memoryStore();
  store.objects.set(curriculumStoragePath("file"), bytes);
  let calls = 0;
  const stored: string[] = [];
  const first = await extractTutorCurriculumRange({
    permitted: true,
    fileId: "file",
    pageStart: 1,
    pageEnd: 1,
    sha256: sha,
    secret,
    store,
    call: async () => {
      calls += 1;
      if (calls === 1) return { data: null, error: { message: "TUTOR_BUSY" } };
      return { data: { originalId: "kept", retry: false }, error: null };
    },
  });
  const second = await extractTutorCurriculumRange({
    permitted: true,
    fileId: "file",
    pageStart: 1,
    pageEnd: 1,
    sha256: sha,
    secret,
    store,
    call: async (_fn, args) => {
      calls += 1;
      stored.push(String(args.p_extraction_text));
      return { data: { originalId: "kept", retry: false }, error: null };
    },
  });
  assert.deepEqual(first, { ok: false, code: "busy" });
  assert.equal(second.ok && second.retry === false && stored.length === 1 && stored[0].includes("Retry page"), true);
  assert.equal(store.objects.size, 1);
});

test("a signed upload cannot replace the ready original, and a checksum mismatch is not extracted", async () => {
  const signed: string[] = [];
  const store = memoryStore();
  store.sign = async (path) => {
    signed.push(path);
    return { token: "one-object-token" };
  };
  const begun = await beginTutorCurriculumUpload({
    permitted: true,
    filename: "curriculum.pdf",
    byteSize: TUTOR_MAX_ORIGINAL_BYTES + 1,
    store,
    call: async () => ({ data: { fileId: "file", storagePath: curriculumStoragePath("file") }, error: null }),
  });
  assert.equal(begun.ok, true);
  if (!begun.ok) return;
  assert.deepEqual(signed, [curriculumUploadPath("file")]);
  const original = new Uint8Array([1, 2, 3]);
  store.objects.set(curriculumStoragePath("file"), original);
  assert.equal(await store.put(curriculumStoragePath("file"), new Uint8Array([9, 9, 9])), "exists");
  assert.deepEqual(store.objects.get(curriculumStoragePath("file")), original);
  let removed = false;
  store.remove = async () => {
    removed = true;
    return true;
  };
  const extracted = await extractTutorCurriculumRange({
    permitted: true,
    fileId: "file",
    pageStart: 1,
    pageEnd: 1,
    sha256: "ab".repeat(32),
    secret,
    store,
    call: async () => ({ data: null, error: { message: "should not stage" } }),
  });
  assert.deepEqual(extracted, { ok: false, code: "immutable" });
  assert.equal(removed, false);
});

test("a busy commit leaves the stored original in place", async () => {
  const store = memoryStore();
  const fileId = "22222222-2222-4222-8222-222222222222";
  const bytes = buildTextPdf([[{ text: "Held page", x: 72, y: 720 }]]);
  store.objects.set(curriculumStoragePath(fileId), bytes);
  let aborted = false;
  const completed = await completeTutorCurriculumUpload({
    permitted: true,
    fileId,
    secret,
    store,
    call: async (fn) => {
      if (fn === "admin_abort_tutor_curriculum_file") aborted = true;
      return { data: null, error: { message: "TUTOR_BUSY" } };
    },
  });
  assert.deepEqual(completed, { ok: false, code: "busy" });
  assert.equal(aborted, false);
  assert.equal(store.objects.has(curriculumStoragePath(fileId)), true);
});

test("cleanup of a missing row can be retried without touching a ready original", async () => {
  const ready = memoryStore();
  ready.objects.set(curriculumUploadPath("ready"), new Uint8Array([1]));
  ready.objects.set(curriculumStoragePath("ready"), new Uint8Array([2]));
  const reconciled = await reconcileTutorCurriculumObjects({
    fileId: "ready",
    store: ready,
    call: async () => ({ data: { status: "ready" }, error: null }),
  });
  assert.deepEqual(reconciled, { ok: true, status: "ready" });
  assert.equal(ready.objects.has(curriculumUploadPath("ready")), false);
  assert.deepEqual(ready.objects.get(curriculumStoragePath("ready")), new Uint8Array([2]));

  let fails = true;
  const absent = memoryStore();
  absent.objects.set(curriculumStoragePath("gone"), new Uint8Array([4]));
  absent.remove = async (path) => {
    if (fails) return false;
    absent.objects.delete(path);
    return true;
  };
  const first = await reconcileTutorCurriculumObjects({
    fileId: "gone",
    store: absent,
    call: async () => ({ data: { status: "absent" }, error: null }),
  });
  assert.equal(first.ok, false);
  assert.equal(absent.objects.has(curriculumStoragePath("gone")), true);
  fails = false;
  const second = await reconcileTutorCurriculumObjects({
    fileId: "gone",
    store: absent,
    call: async () => ({ data: { status: "absent" }, error: null }),
  });
  assert.deepEqual(second, { ok: true, status: "absent" });
  assert.equal(absent.objects.has(curriculumStoragePath("gone")), false);
});

test("identical uploaded bytes reuse the stored file and remove only the new objects", async () => {
  const bytes = buildTextPdf([[{ text: "Same page", x: 72, y: 720 }]]);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const existing = "33333333-3333-4333-8333-333333333333";
  const incoming = "44444444-4444-4444-8444-444444444444";
  const store = memoryStore();
  store.objects.set(curriculumStoragePath(existing), bytes);
  store.objects.set(curriculumUploadPath(incoming), bytes);
  let aborted = false;
  const completed = await completeTutorCurriculumUpload({
    permitted: true,
    fileId: incoming,
    secret,
    store,
    call: async (fn) => {
      if (fn === "admin_read_tutor_curriculum_upload_state") {
        return { data: { status: "pending", byteSize: bytes.byteLength, storagePath: curriculumStoragePath(incoming) }, error: null };
      }
      if (fn === "admin_reuse_tutor_curriculum_file") {
        return { data: { fileId: existing, reused: true, storagePath: curriculumStoragePath(existing), pageCount: 1, contentSha256: sha256 }, error: null };
      }
      if (fn === "admin_abort_tutor_curriculum_file") {
        aborted = true;
        return { data: { status: "aborted" }, error: null };
      }
      return { data: null, error: { message: "unexpected" } };
    },
  });
  assert.deepEqual(completed, { ok: true, fileId: existing, pageCount: 1 });
  assert.equal(aborted, true);
  assert.equal(store.objects.has(curriculumStoragePath(existing)), true);
  assert.equal(store.objects.has(curriculumUploadPath(incoming)), false);
  assert.equal(store.objects.has(curriculumStoragePath(incoming)), false);
});

test("a storage failure while deleting an unused PDF leaves the object for a safe retry", async () => {
  const fileId = "55555555-5555-4555-8555-555555555555";
  const store = memoryStore();
  store.objects.set(curriculumStoragePath(fileId), new Uint8Array([9]));
  let removes = 0;
  store.remove = async (path) => {
    removes += 1;
    if (removes === 1) return false;
    store.objects.delete(path);
    return true;
  };
  let finished = 0;
  const call = async (fn: string) => {
    if (fn === "admin_begin_tutor_curriculum_deletion") return { data: { outcome: "deleting", storagePath: curriculumStoragePath(fileId), contentSha256: "ab".repeat(32) }, error: null };
    if (fn === "admin_finish_tutor_curriculum_deletion") {
      finished += 1;
      return { data: { outcome: "deleted" }, error: null };
    }
    return { data: null, error: { message: "unexpected" } };
  };
  const first = await deleteUnusedTutorCurriculumFile({ fileId, secret, store, call });
  assert.deepEqual(first, { ok: false, code: "busy" });
  assert.equal(finished, 0);
  assert.equal(store.objects.has(curriculumStoragePath(fileId)), true);
  const second = await deleteUnusedTutorCurriculumFile({ fileId, secret, store, call });
  assert.equal(finished, 1);
  assert.deepEqual(second, { ok: true, outcome: "deleted" });
  assert.equal(store.objects.has(curriculumStoragePath(fileId)), false);
});
