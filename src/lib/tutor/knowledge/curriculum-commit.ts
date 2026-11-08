import { createHash } from "node:crypto";

import { tutorActionCode } from "./action-code.ts";
import { inspectTutorPdf, extractTutorPdf } from "./pdf-extract.ts";
import { tutorCurriculumFileSeal, tutorCurriculumRangeSeal, tutorCurriculumRemovalSeal } from "./pdf-seal.ts";
import { TUTOR_CURRICULUM_BUCKET, TUTOR_MAX_CURRICULUM_BYTES, TUTOR_MAX_ORIGINAL_BYTES } from "./limits.ts";

export { TUTOR_CURRICULUM_BUCKET };

type Rpc = (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;

export type CurriculumStore = {
  get(path: string): Promise<Uint8Array | null>;
  /** Writes the verified bytes once. An existing object is left unchanged. */
  put(path: string, bytes: Uint8Array): Promise<"stored" | "exists" | "failed">;
  /** Storage API removal. True when the object is gone, including when it was already absent. */
  remove(path: string): Promise<boolean>;
  sign(path: string): Promise<{ token: string } | null>;
};

function codeOf(error: { message: string } | null) {
  return error ? tutorActionCode(error.message) : "generic";
}

function pdfName(filename: string) {
  const name = filename.split(/[/\\]/).pop()?.trim() ?? "";
  return /\.pdf$/i.test(name) ? name : "";
}

export function curriculumStoragePath(fileId: string) {
  return `${fileId}/original.pdf`;
}

/** Signed upload target. It is not the ready original. */
export function curriculumUploadPath(fileId: string) {
  return `${fileId}/upload.pdf`;
}

export async function beginTutorCurriculumUpload(input: {
  permitted: boolean;
  filename: string;
  byteSize: number;
  store: CurriculumStore;
  call: Rpc;
}) {
  if (!input.permitted) return { ok: false as const, code: "forbidden" as const };
  const name = pdfName(input.filename);
  if (!name || input.byteSize <= TUTOR_MAX_ORIGINAL_BYTES) return { ok: false as const, code: "invalid" as const };
  if (input.byteSize > TUTOR_MAX_CURRICULUM_BYTES) return { ok: false as const, code: "curriculum_too_large" as const };
  const reserved = await input.call("admin_reserve_tutor_curriculum_file", {
    p_filename: name,
    p_byte_size: input.byteSize,
  });
  if (reserved.error || !reserved.data || typeof reserved.data !== "object") {
    return { ok: false as const, code: codeOf(reserved.error) };
  }
  const fileId = (reserved.data as { fileId?: unknown }).fileId;
  const storagePath = (reserved.data as { storagePath?: unknown }).storagePath;
  if (typeof fileId !== "string" || storagePath !== curriculumStoragePath(fileId)) {
    return { ok: false as const, code: "generic" as const };
  }
  const uploadPath = curriculumUploadPath(fileId);
  const signed = await input.store.sign(uploadPath);
  if (!signed) {
    await input.call("admin_abort_tutor_curriculum_file", { p_file_id: fileId });
    return { ok: false as const, code: "unavailable" as const };
  }
  return { ok: true as const, fileId, storagePath, uploadPath, token: signed.token };
}

async function removeStoredObject(store: CurriculumStore, path: string) {
  try {
    return await store.remove(path);
  } catch {
    return false;
  }
}

/**
 * Removes objects only after the database says they are not a ready original.
 * A ready file loses only its leftover upload object. An absent row can lose both.
 * A pending row is left untouched so a commit still in progress is not deleted.
 */
export async function reconcileTutorCurriculumObjects(input: { fileId: string; store: CurriculumStore; call: Rpc }) {
  const state = await input.call("admin_read_tutor_curriculum_upload_state", { p_file_id: input.fileId });
  if (state.error) return { ok: false as const, code: codeOf(state.error), status: "unknown" as const };
  const status = state.data && typeof state.data === "object" ? (state.data as { status?: unknown }).status : null;
  if (status === "ready") {
    const removed = await removeStoredObject(input.store, curriculumUploadPath(input.fileId));
    return removed
      ? { ok: true as const, status: "ready" as const }
      : { ok: false as const, code: "busy" as const, status: "ready" as const };
  }
  if (status === "pending" || status === "deleting") return { ok: true as const, status };
  if (status !== "absent") return { ok: false as const, code: "generic" as const, status: "unknown" as const };
  const uploadRemoved = await removeStoredObject(input.store, curriculumUploadPath(input.fileId));
  const canonicalRemoved = await removeStoredObject(input.store, curriculumStoragePath(input.fileId));
  return uploadRemoved && canonicalRemoved
    ? { ok: true as const, status: "absent" as const }
    : { ok: false as const, code: "busy" as const, status: "absent" as const };
}

export async function abortTutorCurriculumUpload(input: { fileId: string; store: CurriculumStore; call: Rpc }) {
  const aborted = await input.call("admin_abort_tutor_curriculum_file", { p_file_id: input.fileId });
  if (aborted.error) return { ok: false as const, code: codeOf(aborted.error) };
  const uploadRemoved = await removeStoredObject(input.store, curriculumUploadPath(input.fileId));
  const canonicalRemoved = await removeStoredObject(input.store, curriculumStoragePath(input.fileId));
  if (!uploadRemoved || !canonicalRemoved) return { ok: false as const, code: "busy" as const };
  return { ok: true as const };
}

export async function completeTutorCurriculumUpload(input: {
  permitted: boolean;
  fileId: string;
  secret: string;
  store: CurriculumStore;
  call: Rpc;
}) {
  if (!input.permitted) return { ok: false as const, code: "forbidden" as const };
  const canonical = curriculumStoragePath(input.fileId);
  const uploadPath = curriculumUploadPath(input.fileId);
  if (input.secret.trim().length < 32) {
    const aborted = await abortTutorCurriculumUpload({ fileId: input.fileId, store: input.store, call: input.call });
    return { ok: false as const, code: aborted.ok ? "unavailable" as const : aborted.code };
  }
  const pendingState = await input.call("admin_read_tutor_curriculum_upload_state", { p_file_id: input.fileId });
  const pendingRow = pendingState.data && typeof pendingState.data === "object"
    ? (pendingState.data as { status?: unknown; byteSize?: unknown })
    : null;
  const reservedBytes = typeof pendingRow?.byteSize === "number" ? pendingRow.byteSize : null;

  let bytes = await input.store.get(canonical);
  if (!bytes) {
    const uploaded = await input.store.get(uploadPath);
    if (!uploaded) {
      const aborted = await abortTutorCurriculumUpload({ fileId: input.fileId, store: input.store, call: input.call });
      return { ok: false as const, code: aborted.ok ? "invalid" as const : aborted.code };
    }
    if (uploaded.byteLength > TUTOR_MAX_CURRICULUM_BYTES) {
      const aborted = await abortTutorCurriculumUpload({ fileId: input.fileId, store: input.store, call: input.call });
      return { ok: false as const, code: aborted.ok ? "curriculum_too_large" as const : aborted.code };
    }
    if (reservedBytes !== null && uploaded.byteLength !== reservedBytes) {
      const aborted = await abortTutorCurriculumUpload({ fileId: input.fileId, store: input.store, call: input.call });
      return { ok: false as const, code: aborted.ok ? "invalid" as const : aborted.code };
    }
    const inspectedUpload = await inspectTutorPdf(uploaded);
    if (!inspectedUpload.ok) {
      const aborted = await abortTutorCurriculumUpload({ fileId: input.fileId, store: input.store, call: input.call });
      const code = inspectedUpload.code === "too_many_pages" ? "curriculum_too_many_pages" as const : inspectedUpload.code;
      return { ok: false as const, code: aborted.ok ? code : aborted.code };
    }
    const placed = await input.store.put(canonical, uploaded);
    if (placed === "failed") return { ok: false as const, code: "unavailable" as const };
    bytes = placed === "stored" ? uploaded : await input.store.get(canonical);
    if (!bytes) return { ok: false as const, code: "unavailable" as const };
  }
  if (reservedBytes !== null && bytes.byteLength !== reservedBytes) {
    const aborted = await abortTutorCurriculumUpload({ fileId: input.fileId, store: input.store, call: input.call });
    return { ok: false as const, code: aborted.ok ? "invalid" as const : aborted.code };
  }
  if (bytes.byteLength > TUTOR_MAX_CURRICULUM_BYTES) {
    const aborted = await abortTutorCurriculumUpload({ fileId: input.fileId, store: input.store, call: input.call });
    return { ok: false as const, code: aborted.ok ? "curriculum_too_large" as const : aborted.code };
  }
  const inspected = await inspectTutorPdf(bytes);
  if (!inspected.ok) {
    const aborted = await abortTutorCurriculumUpload({ fileId: input.fileId, store: input.store, call: input.call });
    const code = inspected.code === "too_many_pages" ? "curriculum_too_many_pages" as const : inspected.code;
    return { ok: false as const, code: aborted.ok ? code : aborted.code === "forbidden" ? "immutable" as const : aborted.code };
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const committed = await input.call("admin_reuse_tutor_curriculum_file", {
    p_file_id: input.fileId,
    p_sha: sha256,
    p_page_count: inspected.pageCount,
    p_byte_size: bytes.byteLength,
    p_seal: tutorCurriculumFileSeal(sha256, bytes.byteLength, inspected.pageCount, canonical, input.secret.trim()),
  });
  if (committed.error) {
    const code = codeOf(committed.error);
    if (code === "invalid") await abortTutorCurriculumUpload({ fileId: input.fileId, store: input.store, call: input.call });
    return { ok: false as const, code };
  }
  const row = committed.data && typeof committed.data === "object" ? committed.data as { fileId?: unknown; reused?: unknown; storagePath?: unknown; pageCount?: unknown; contentSha256?: unknown } : null;
  const pageCount = typeof row?.pageCount === "number" ? row.pageCount : inspected.pageCount;
  if (row?.reused === true && typeof row.fileId === "string" && row.fileId !== input.fileId) {
    const existingPath = typeof row.storagePath === "string" ? row.storagePath : curriculumStoragePath(row.fileId);
    const existingBytes = await input.store.get(existingPath);
    const existingSha = existingBytes ? createHash("sha256").update(existingBytes).digest("hex") : "";
    if (!existingBytes || existingSha !== sha256 || row.contentSha256 !== sha256) {
      const stored = await input.call("admin_commit_tutor_curriculum_file", {
        p_file_id: input.fileId,
        p_sha: sha256,
        p_page_count: inspected.pageCount,
        p_byte_size: bytes.byteLength,
        p_seal: tutorCurriculumFileSeal(sha256, bytes.byteLength, inspected.pageCount, canonical, input.secret.trim()),
      });
      if (stored.error) return { ok: false as const, code: codeOf(stored.error) };
      await removeStoredObject(input.store, uploadPath);
      return { ok: true as const, fileId: input.fileId, pageCount: inspected.pageCount };
    }
    const aborted = await abortTutorCurriculumUpload({ fileId: input.fileId, store: input.store, call: input.call });
    if (!aborted.ok) {
      await reconcileTutorCurriculumObjects({ fileId: input.fileId, store: input.store, call: input.call });
      return { ok: false as const, code: aborted.code };
    }
    return { ok: true as const, fileId: row.fileId, pageCount };
  }
  await removeStoredObject(input.store, uploadPath);
  return { ok: true as const, fileId: typeof row?.fileId === "string" ? row.fileId : input.fileId, pageCount };
}

export async function deleteUnusedTutorCurriculumFile(input: { fileId: string; secret: string; store: CurriculumStore; call: Rpc }) {
  if (input.secret.trim().length < 32) return { ok: false as const, code: "unavailable" as const };
  const begun = await input.call("admin_begin_tutor_curriculum_deletion", { p_file_id: input.fileId });
  if (begun.error) return { ok: false as const, code: codeOf(begun.error) };
  const started = begun.data && typeof begun.data === "object" ? begun.data as { outcome?: unknown; storagePath?: unknown; contentSha256?: unknown } : null;
  if (started?.outcome === "already_removed") return { ok: true as const, outcome: "already_removed" as const };
  if (started?.outcome !== "deleting" || typeof started.storagePath !== "string" || typeof started.contentSha256 !== "string") return { ok: false as const, code: "generic" as const };
  const uploadRemoved = await removeStoredObject(input.store, curriculumUploadPath(input.fileId));
  if (!uploadRemoved) return { ok: false as const, code: "busy" as const };
  const canonicalRemoved = await removeStoredObject(input.store, started.storagePath);
  if (!canonicalRemoved) return { ok: false as const, code: "busy" as const };
  const finished = await input.call("admin_finish_tutor_curriculum_deletion", {
    p_file_id: input.fileId,
    p_removal_seal: tutorCurriculumRemovalSeal(input.fileId, started.contentSha256, started.storagePath, input.secret.trim()),
  });
  if (finished.error) return { ok: false as const, code: codeOf(finished.error) };
  const outcome = finished.data && typeof finished.data === "object" ? (finished.data as { outcome?: unknown }).outcome : null;
  if (outcome === "protected") return { ok: false as const, code: "protected" as const };
  if (outcome !== "deleted" && outcome !== "already_removed") return { ok: false as const, code: "generic" as const };
  return { ok: true as const, outcome: outcome === "already_removed" ? "already_removed" as const : "deleted" as const };
}

/** Notes for a bounded range. Incomplete markers are explicit; they never imply a full document. */
export function tutorCurriculumExtractionNotes(input: {
  extractedNotes: readonly string[];
  pageStart: number;
  pageEnd: number;
  pageCount: number;
}) {
  const notes = [...input.extractedNotes];
  notes.push(`page_count:${input.pageCount}`);
  if (input.pageEnd < input.pageCount) {
    notes.push(`incomplete:${input.pageEnd + 1}-${input.pageCount}`);
  }
  return notes;
}

export async function extractTutorCurriculumRange(input: {
  permitted: boolean;
  fileId: string;
  pageStart: number;
  pageEnd: number;
  sha256: string;
  secret: string;
  store: CurriculumStore;
  call: Rpc;
  pageCount?: number;
}) {
  if (!input.permitted) return { ok: false as const, code: "forbidden" as const };
  if (input.secret.trim().length < 32) return { ok: false as const, code: "unavailable" as const };
  const bytes = await input.store.get(curriculumStoragePath(input.fileId));
  if (!bytes) return { ok: false as const, code: "not_found" as const };
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== input.sha256) return { ok: false as const, code: "immutable" as const };
  const inspected = input.pageCount !== undefined
    ? { ok: true as const, pageCount: input.pageCount }
    : await inspectTutorPdf(bytes);
  if (!inspected.ok) return { ok: false as const, code: inspected.code };
  if (input.pageEnd > inspected.pageCount) return { ok: false as const, code: "range" as const };
  const extracted = await extractTutorPdf(bytes, { pageStart: input.pageStart, pageEnd: input.pageEnd });
  if (!extracted.ok) return { ok: false as const, code: extracted.code === "too_long" || extracted.code === "range" ? "range" as const : extracted.code };
  const notes = tutorCurriculumExtractionNotes({
    extractedNotes: extracted.notes,
    pageStart: input.pageStart,
    pageEnd: input.pageEnd,
    pageCount: inspected.pageCount,
  });
  const staged = await input.call("admin_stage_tutor_curriculum_range", {
    p_file_id: input.fileId,
    p_page_start: input.pageStart,
    p_page_end: input.pageEnd,
    p_extraction_text: extracted.text.trim(),
    p_extraction_notes: notes,
    p_seal: tutorCurriculumRangeSeal(input.sha256, input.pageStart, input.pageEnd, extracted.text, notes, input.secret.trim()),
  });
  if (staged.error) return { ok: false as const, code: codeOf(staged.error) };
  const row = staged.data && typeof staged.data === "object" ? staged.data as { originalId?: unknown; retry?: unknown } : null;
  const originalId = row?.originalId;
  if (typeof originalId !== "string") return { ok: false as const, code: "generic" as const };
  return {
    ok: true as const,
    originalId,
    pageStart: input.pageStart,
    pageEnd: input.pageEnd,
    pageCount: inspected.pageCount,
    incomplete: input.pageEnd < inspected.pageCount,
    retry: row?.retry === true,
  };
}
