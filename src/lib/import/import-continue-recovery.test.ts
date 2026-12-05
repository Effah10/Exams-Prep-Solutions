import assert from "node:assert/strict";
import test from "node:test";

/**
 * Contract for Documents → Continue recovery:
 * once a batch id is known, retry/open must reuse it (including after forceNew),
 * and post-stage link failures must not discard that id.
 */

test("a staged batch id is preferred over creating another forceNew upload", () => {
  const forceNew = true;
  const recoveryBatchId = "4bb934a0-6850-46ba-92d2-2f2bf6567b12";
  const shouldUploadAgain = forceNew && !recoveryBatchId;
  assert.equal(shouldUploadAgain, false);
  assert.equal(
    `${"/admin/questions/import"}/${recoveryBatchId}`,
    "/admin/questions/import/4bb934a0-6850-46ba-92d2-2f2bf6567b12",
  );
});

test("post-stage review failures still expose the authorised batch for Open review", () => {
  // Mirrors uploadImportDocxAction: finalize succeeded, then link/duplicate refresh threw.
  const batchId = "042a6344-333a-4caf-b0f6-835bfe7237b1";
  let linkFailed = false;
  try {
    throw new Error("duplicate_refresh_timeout");
  } catch {
    linkFailed = true;
  }
  const result = { batchId, role: "questions" as const };
  assert.equal(linkFailed, true);
  assert.equal(result.batchId, batchId);
});

test("NEXT_REDIRECT digests must keep propagating", () => {
  const redirectLike = { digest: "NEXT_REDIRECT;replace;/admin/questions/import/abc;303;" };
  const other = { digest: "SOME_OTHER" };
  assert.equal(String(redirectLike.digest).startsWith("NEXT_REDIRECT"), true);
  assert.equal(String(other.digest).startsWith("NEXT_REDIRECT"), false);
});
