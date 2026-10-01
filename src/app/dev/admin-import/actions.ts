"use server";

import type { ImportUploadState } from "@/lib/import/import-batch-actions";
import type { UpdateImportItemResult } from "@/lib/import/import-batch-actions";
import { DEV_IMPORT_FIXTURE } from "@/app/dev/admin-import/fixture";

type DevImportStore = { reviewStamp: string; tick: number; uploadOutcome: ImportUploadState };

function store(): DevImportStore {
  const root = globalThis as typeof globalThis & { __devImportStore?: DevImportStore };
  if (!root.__devImportStore) {
    root.__devImportStore = {
      reviewStamp: DEV_IMPORT_FIXTURE.items[0]!.updatedAt,
      tick: 0,
      uploadOutcome: {},
    };
  }
  return root.__devImportStore;
}

export async function fixtureUploadImportAction(
  _previous: ImportUploadState,
  formData: FormData,
): Promise<ImportUploadState> {
  const file = formData.get("file");
  const bag = store();
  if (!(file instanceof File)) {
    bag.uploadOutcome = { error: "missingFile" };
    return bag.uploadOutcome;
  }
  if (file.name.toLowerCase().includes("resume")) {
    bag.uploadOutcome = { batchId: DEV_IMPORT_FIXTURE.id, resume: true };
    return bag.uploadOutcome;
  }
  bag.uploadOutcome = { batchId: DEV_IMPORT_FIXTURE.id };
  return bag.uploadOutcome;
}

export async function fixtureUpdateImportItemAction(
  _previous: unknown,
  formData: FormData,
): Promise<UpdateImportItemResult> {
  const expected = String(formData.get("expectedUpdatedAt") ?? "");
  if (!expected) return { error: "invalid" };
  const bag = store();
  if (expected !== bag.reviewStamp) return { error: "conflict" };
  bag.tick += 1;
  bag.reviewStamp = `2026-09-30T10:00:${String(bag.tick).padStart(2, "0")}.000Z`;
  return { ok: true, updatedAt: bag.reviewStamp };
}

export async function fixtureResolveImportWarningAction(
  _previous: unknown,
  formData: FormData,
): Promise<UpdateImportItemResult> {
  const expected = String(formData.get("expectedUpdatedAt") ?? "");
  if (!expected) return { error: "invalid" };
  const bag = store();
  if (expected !== bag.reviewStamp) return { error: "conflict" };
  bag.tick += 1;
  bag.reviewStamp = `2026-09-30T10:00:${String(bag.tick).padStart(2, "0")}.000Z`;
  return { ok: true, updatedAt: bag.reviewStamp };
}
